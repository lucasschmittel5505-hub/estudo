/**
 * Salvamento: guarda as mudanças no aparelho e as aplica no PDF do Drive.
 *
 * Garantias (cobertas pelos testes):
 * - A cópia local (PendingSave) só é apagada depois que o Drive confirma o envio.
 * - Só as mudanças do app são aplicadas, sempre sobre a versão mais nova do Drive:
 *   o que foi feito em outro aparelho ou programa no meio tempo é preservado.
 * - Se o PDF mudou de um jeito que não dá para juntar (mudou o número de páginas),
 *   o original não é tocado: o app cria "<nome> - conflito.pdf" na mesma pasta.
 * - Mudanças feitas durante um envio não se perdem: ficam para o próximo envio.
 * - Só mexe em arquivos dentro das pastas escolhidas, e nunca apaga nada no Drive.
 */
import type { Annotation } from '../annotations/model';
import type { ApplyResult, DeleteRef } from '../annotations/pdfAnnotations';
import type { DriveClient, DriveFile } from '../drive/driveClient';
import type { ScopeGuard } from '../repo/scopeGuard';
import type { LocalStore } from '../storage/localStore';

export type SaveTarget = { fileId: string; name: string; parentId: string; baseModifiedTime: string; pageCount?: number };

export type FlushResult =
  | { kind: 'nothing' }
  /** merged: o Drive tinha mudanças de outro lugar, e elas foram juntadas com as daqui. */
  | { kind: 'saved'; file: DriveFile; merged: boolean }
  | { kind: 'conflict'; file: DriveFile }
  | { kind: 'error'; error: Error };

export type Applier = (pdf: Uint8Array, upserts: Annotation[], deletes: DeleteRef[]) => Promise<ApplyResult>;

/** Carrega o gravador de PDF só quando precisa (a biblioteca abre mais leve). */
const lazyApply: Applier = async (pdf, upserts, deletes) =>
  (await import('../annotations/pdfAnnotations')).applyChanges(pdf, upserts, deletes);

export function conflictName(name: string): string {
  return `${name.replace(/\.pdf$/i, '')} - conflito.pdf`;
}

export class SaveService {
  private locks = new Map<string, Promise<unknown>>();

  constructor(
    private drive: DriveClient,
    private store: LocalStore,
    private guard: Pick<ScopeGuard, 'assertInside'>,
    private apply: Applier = lazyApply,
  ) {}

  /** Salva no aparelho as mudanças ainda não enviadas deste PDF. Sem mudanças, apaga a cópia. */
  async saveDraft(target: SaveTarget, upserts: Annotation[], deletes: DeleteRef[], revision: number): Promise<void> {
    const existing = await this.store.getPending(target.fileId);
    if (upserts.length === 0 && deletes.length === 0 && existing?.status !== 'uploading') {
      if (existing) await this.store.deletePending(target.fileId);
      return;
    }
    await this.store.putPending({
      fileId: target.fileId,
      name: target.name,
      parentId: target.parentId,
      baseModifiedTime: existing?.baseModifiedTime ?? target.baseModifiedTime,
      pageCount: existing?.pageCount ?? target.pageCount,
      upserts,
      deletes,
      revision,
      status: existing?.status === 'uploading' ? 'uploading' : 'draft',
      lastError: existing?.lastError,
      updatedAt: Date.now(),
    });
  }

  /** Envia ao Drive o que estiver pendente para este arquivo. Um envio por vez por arquivo. */
  flush(fileId: string): Promise<FlushResult> {
    const previous = this.locks.get(fileId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => this.doFlush(fileId));
    this.locks.set(fileId, run);
    void run.finally(() => {
      if (this.locks.get(fileId) === run) this.locks.delete(fileId);
    });
    return run;
  }

  async flushAll(): Promise<FlushResult[]> {
    const pending = await this.store.listPending();
    const results: FlushResult[] = [];
    for (const p of pending) results.push(await this.flush(p.fileId));
    return results;
  }

  private async doFlush(fileId: string): Promise<FlushResult> {
    const pending = await this.store.getPending(fileId);
    if (!pending) return { kind: 'nothing' };
    if (pending.upserts.length === 0 && pending.deletes.length === 0) {
      await this.store.deletePending(fileId);
      return { kind: 'nothing' };
    }
    const revision = pending.revision;

    try {
      await this.guard.assertInside(fileId);
      await this.store.putPending({ ...pending, status: 'uploading', updatedAt: Date.now() });

      const remote = await this.drive.getFile(fileId);
      const changedRemotely = remote.modifiedTime !== pending.baseModifiedTime;

      // Sempre a versão mais nova do Drive (do aparelho, se for a mesma).
      const cached = await this.store.getCachedFile(fileId);
      const latest =
        cached && cached.modifiedTime === remote.modifiedTime ? cached.bytes : await this.drive.download(fileId);

      const { bytes, pageCount } = await this.apply(latest, pending.upserts, pending.deletes);

      if (changedRemotely && pending.pageCount !== undefined && pageCount !== pending.pageCount) {
        // Páginas incluídas ou tiradas em outro lugar: as anotações cairiam na página errada.
        const copyBytes =
          cached && cached.modifiedTime === pending.baseModifiedTime
            ? (await this.apply(cached.bytes, pending.upserts, pending.deletes)).bytes
            : bytes;
        const copy = await this.drive.createFile(conflictName(pending.name), pending.parentId, copyBytes);
        await this.finish(fileId, revision, null);
        return { kind: 'conflict', file: copy };
      }

      const updated = await this.drive.updateContent(fileId, bytes);
      await this.store.putCachedFile({ fileId, modifiedTime: updated.modifiedTime, bytes });
      await this.finish(fileId, revision, updated.modifiedTime, pageCount);
      return { kind: 'saved', file: updated, merged: changedRemotely };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      const current = await this.store.getPending(fileId);
      if (current) {
        await this.store.putPending({ ...current, status: 'error', lastError: error.message, updatedAt: Date.now() });
      }
      return { kind: 'error', error };
    }
  }

  /**
   * Se nada mudou durante o envio, a cópia local some. Se mudou, ela continua,
   * agora sobre a versão nova do arquivo (aplicar de novo as mesmas mudanças não
   * duplica nada).
   */
  private async finish(fileId: string, revision: number, newBase: string | null, pageCount?: number): Promise<void> {
    const current = await this.store.getPending(fileId);
    if (!current) return;
    if (current.revision === revision || newBase === null) {
      await this.store.deletePending(fileId);
      return;
    }
    await this.store.putPending({
      ...current,
      baseModifiedTime: newBase,
      pageCount: pageCount ?? current.pageCount,
      status: 'draft',
      lastError: undefined,
      updatedAt: Date.now(),
    });
  }
}
