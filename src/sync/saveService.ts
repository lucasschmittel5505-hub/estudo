/**
 * Salvamento: guarda as anotações no aparelho e as envia para o PDF no Drive.
 *
 * Garantias (cobertas pelos testes):
 * - A cópia local (PendingSave) só é apagada depois que o Drive confirma o envio.
 * - Se o PDF mudou no Drive desde que foi aberto, o original não é sobrescrito:
 *   o app cria "<nome> - conflito.pdf" na mesma pasta.
 * - Traços feitos durante um envio não se perdem: ficam para o próximo envio.
 * - Só mexe em arquivos dentro das pastas escolhidas, e nunca apaga nada no Drive.
 */
import type { Stroke } from '../annotations/model';
import { embedStrokes } from '../annotations/pdfWriter';
import type { DriveClient, DriveFile } from '../drive/driveClient';
import type { ScopeGuard } from '../repo/scopeGuard';
import type { LocalStore, PendingSave } from '../storage/localStore';

export type SaveTarget = { fileId: string; name: string; parentId: string; baseModifiedTime: string };

export type FlushResult =
  | { kind: 'nothing' }
  | { kind: 'saved'; file: DriveFile; uploadedIds: string[] }
  | { kind: 'conflict'; file: DriveFile; uploadedIds: string[] }
  | { kind: 'error'; error: Error };

export type Embedder = (pdf: Uint8Array, strokes: Stroke[]) => Promise<Uint8Array>;

export function conflictName(name: string): string {
  return `${name.replace(/\.pdf$/i, '')} - conflito.pdf`;
}

export class SaveService {
  private locks = new Map<string, Promise<unknown>>();

  constructor(
    private drive: DriveClient,
    private store: LocalStore,
    private guard: Pick<ScopeGuard, 'assertInside'>,
    private embed: Embedder = embedStrokes,
  ) {}

  /** Salva no aparelho as anotações ainda não enviadas. */
  async saveDraft(target: SaveTarget, strokes: Stroke[]): Promise<void> {
    const existing = await this.store.getPending(target.fileId);
    if (strokes.length === 0 && !existing) return;
    await this.store.putPending({
      fileId: target.fileId,
      name: target.name,
      parentId: target.parentId,
      baseModifiedTime: existing?.baseModifiedTime ?? target.baseModifiedTime,
      strokes,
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
    if (pending.strokes.length === 0) {
      await this.store.deletePending(fileId);
      return { kind: 'nothing' };
    }
    const uploadedIds = pending.strokes.map((s) => s.id);

    try {
      await this.guard.assertInside(fileId);
      await this.store.putPending({ ...pending, status: 'uploading', updatedAt: Date.now() });

      const remote = await this.drive.getFile(fileId);
      const changedRemotely = remote.modifiedTime !== pending.baseModifiedTime;

      let base: Uint8Array;
      const cached = await this.store.getCachedFile(fileId);
      if (cached && cached.modifiedTime === pending.baseModifiedTime) base = cached.bytes;
      else base = await this.drive.download(fileId);

      const output = await this.embed(base, pending.strokes);

      if (changedRemotely) {
        const copy = await this.drive.createFile(conflictName(pending.name), pending.parentId, output);
        await this.finish(fileId, uploadedIds, null);
        return { kind: 'conflict', file: copy, uploadedIds };
      }

      const updated = await this.drive.updateContent(fileId, output);
      await this.store.putCachedFile({ fileId, modifiedTime: updated.modifiedTime, bytes: output });
      await this.finish(fileId, uploadedIds, updated.modifiedTime);
      return { kind: 'saved', file: updated, uploadedIds };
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
   * Tira da cópia local só os traços que acabaram de ser enviados. Traços novos,
   * feitos durante o envio, continuam pendentes sobre a nova versão do arquivo.
   */
  private async finish(fileId: string, uploadedIds: string[], newBase: string | null): Promise<void> {
    const current = await this.store.getPending(fileId);
    if (!current) return;
    const sent = new Set(uploadedIds);
    const remaining = current.strokes.filter((s) => !sent.has(s.id));
    if (remaining.length === 0) {
      await this.store.deletePending(fileId);
      return;
    }
    const next: PendingSave = {
      ...current,
      strokes: remaining,
      baseModifiedTime: newBase ?? current.baseModifiedTime,
      status: 'draft',
      lastError: undefined,
      updatedAt: Date.now(),
    };
    await this.store.putPending(next);
  }
}
