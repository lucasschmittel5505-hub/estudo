/**
 * Salvamento: guarda as anotações no aparelho e as envia para o PDF no Drive.
 *
 * Garantias (cobertas pelos testes):
 * - A cópia local (PendingSave) só é apagada depois que o Drive confirma o envio.
 * - Se o PDF mudou no Drive desde que foi aberto, o original não é sobrescrito:
 *   o app cria "<nome> - conflito.pdf" na mesma pasta.
 * - Mudanças feitas durante um envio não se perdem: ficam para o próximo envio.
 * - Só mexe em arquivos dentro das pastas escolhidas, e nunca apaga nada no Drive.
 */
import type { Annotation } from '../annotations/model';
import type { WriteMode } from '../annotations/pdfAnnotations';
import type { DriveClient, DriveFile } from '../drive/driveClient';
import type { ScopeGuard } from '../repo/scopeGuard';
import type { LocalStore } from '../storage/localStore';

export type SaveTarget = { fileId: string; name: string; parentId: string; baseModifiedTime: string };

export type FlushResult =
  | { kind: 'nothing' }
  | { kind: 'saved'; file: DriveFile }
  | { kind: 'conflict'; file: DriveFile }
  | { kind: 'error'; error: Error };

export type Writer = (pdf: Uint8Array, annotations: Annotation[], mode: WriteMode) => Promise<Uint8Array>;

/** Carrega o gravador de PDF só quando precisa (a biblioteca abre mais leve). */
const lazyWrite: Writer = async (pdf, annotations, mode) =>
  (await import('../annotations/pdfAnnotations')).writeAnnotations(pdf, annotations, mode);

export function conflictName(name: string): string {
  return `${name.replace(/\.pdf$/i, '')} - conflito.pdf`;
}

export class SaveService {
  private locks = new Map<string, Promise<unknown>>();

  constructor(
    private drive: DriveClient,
    private store: LocalStore,
    private guard: Pick<ScopeGuard, 'assertInside'>,
    private write: Writer = lazyWrite,
  ) {}

  /** Salva no aparelho o estado atual das anotações do app neste PDF. */
  async saveDraft(target: SaveTarget, annotations: Annotation[], mode: WriteMode, revision: number): Promise<void> {
    const existing = await this.store.getPending(target.fileId);
    await this.store.putPending({
      fileId: target.fileId,
      name: target.name,
      parentId: target.parentId,
      baseModifiedTime: existing?.baseModifiedTime ?? target.baseModifiedTime,
      annotations,
      mode,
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
    if (pending.mode === 'append' && pending.annotations.length === 0) {
      await this.store.deletePending(fileId);
      return { kind: 'nothing' };
    }
    const revision = pending.revision;

    try {
      await this.guard.assertInside(fileId);
      await this.store.putPending({ ...pending, status: 'uploading', updatedAt: Date.now() });

      const remote = await this.drive.getFile(fileId);
      const changedRemotely = remote.modifiedTime !== pending.baseModifiedTime;

      let base: Uint8Array;
      const cached = await this.store.getCachedFile(fileId);
      if (cached && cached.modifiedTime === pending.baseModifiedTime) base = cached.bytes;
      else base = await this.drive.download(fileId);

      const output = await this.write(base, pending.annotations, pending.mode);

      if (changedRemotely) {
        const copy = await this.drive.createFile(conflictName(pending.name), pending.parentId, output);
        await this.finish(fileId, revision, null);
        return { kind: 'conflict', file: copy };
      }

      const updated = await this.drive.updateContent(fileId, output);
      await this.store.putCachedFile({ fileId, modifiedTime: updated.modifiedTime, bytes: output });
      await this.finish(fileId, revision, updated.modifiedTime);
      return { kind: 'saved', file: updated };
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
   * agora sobre a versão nova do arquivo (as gravações são idempotentes: regravar
   * o mesmo conjunto não duplica nada).
   */
  private async finish(fileId: string, revision: number, newBase: string | null): Promise<void> {
    const current = await this.store.getPending(fileId);
    if (!current) return;
    if (current.revision === revision || newBase === null) {
      await this.store.deletePending(fileId);
      return;
    }
    await this.store.putPending({
      ...current,
      baseModifiedTime: newBase,
      status: 'draft',
      lastError: undefined,
      updatedAt: Date.now(),
    });
  }
}
