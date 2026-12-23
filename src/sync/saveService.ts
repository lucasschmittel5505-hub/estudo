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
import type { ApplyResult, DeleteRef, ExtractedAnnotation } from '../annotations/pdfAnnotations';
import { DriveHttpError, type DriveClient, type DriveFile } from '../drive/driveClient';
import type { ScopeGuard } from '../repo/scopeGuard';
import type { LocalStore, PendingSave } from '../storage/localStore';
import { errorKind, friendlyMessage, MissingPagesError, TrashedError } from './errors';

export type SaveTarget = { fileId: string; name: string; parentId: string; baseModifiedTime: string; pageCount?: number; sheets?: string[] };

/** O que foi aplicado no PDF por um envio. */
export type Sent = { upserts: Annotation[]; deletes: DeleteRef[]; revision: number; sheets?: string[] };

export type FlushResult =
  | { kind: 'nothing' }
  /** merged: o Drive tinha mudanças de outro lugar, e elas foram juntadas com as daqui. */
  | { kind: 'saved'; file: DriveFile; merged: boolean; sent: Sent }
  | { kind: 'conflict'; file: DriveFile; sent: Sent }
  | { kind: 'error'; error: Error };

/** Quem grava e lê as anotações no PDF. apply pode consumir os bytes que recebe. */
export type PdfEngine = {
  apply(pdf: Uint8Array, upserts: Annotation[], deletes: DeleteRef[], sheets?: string[]): Promise<ApplyResult>;
  extract(pdf: Uint8Array): Promise<ExtractedAnnotation[]>;
};

/** Acompanha os envios de um arquivo (o leitor aberto) ou de todos (o sincronizador). */
export type SaveWatcher = {
  /** Vai enviar estas anotações: a partir daqui elas podem estar no Drive. */
  sending?(fileId: string, sent: Sent): void;
  done?(fileId: string, result: FlushResult): void;
};

/** Quantas vezes recomeça se o PDF do Drive mudar bem na hora do envio. */
const MAX_ROUNDS = 4;

export function conflictName(name: string): string {
  return `${name.replace(/\.pdf$/i, '')} - conflito.pdf`;
}

export class SaveService {
  private locks = new Map<string, Promise<unknown>>();
  private watchers = new Set<SaveWatcher>();
  /** Anotações que este objeto já gravou no rascunho de cada arquivo. */
  private owned = new Map<string, Set<string>>();

  constructor(
    private drive: DriveClient,
    private store: LocalStore,
    private guard: Pick<ScopeGuard, 'assertInside'> & Partial<Pick<ScopeGuard, 'remember'>>,
    private engine: PdfEngine,
  ) {}

  watch(watcher: SaveWatcher): () => void {
    this.watchers.add(watcher);
    return () => this.watchers.delete(watcher);
  }

  /** Um aviso que falhe não pode travar os próximos envios. */
  private tell(notify: (w: SaveWatcher) => void) {
    for (const w of this.watchers) {
      try {
        notify(w);
      } catch (err) {
        console.error('Falha ao avisar sobre um envio', err);
      }
    }
  }

  /** Este arquivo está sendo enviado (ou na fila). */
  isSending(fileId: string): boolean {
    return this.locks.has(fileId);
  }

  /** Há algum envio em andamento. */
  get active(): boolean {
    return this.locks.size > 0;
  }

  /**
   * Salva no aparelho as mudanças ainda não enviadas deste PDF. Sem mudanças, apaga a cópia.
   *
   * owned: ids que quem chama conhece. O que já estava no rascunho e não é dele (outra
   * aba, ou uma sessão anterior ainda não carregada) é preservado.
   */
  async saveDraft(target: SaveTarget, upserts: Annotation[], deletes: DeleteRef[], revision: number, owned = this.ownedOf(target.fileId)): Promise<void> {
    for (const a of [...upserts, ...deletes]) owned.add(a.id);
    await this.store.updatePending(target.fileId, (existing) => {
      const others = (item: { id: string }) => !owned.has(item.id);
      const allUpserts = [...(existing?.upserts.filter(others) ?? []), ...upserts];
      const allDeletes = [...(existing?.deletes.filter(others) ?? []), ...deletes];
      const uploading = existing?.status === 'uploading';
      // Folhas pedidas por outra sessão vêm antes, e contam no total de páginas.
      const otherSheets = existing?.sheets?.filter((id) => !target.sheets?.includes(id)) ?? [];
      const sheets = [...otherSheets, ...(target.sheets ?? [])];
      if (!allUpserts.length && !allDeletes.length && !sheets.length && !uploading && !existing?.create) return undefined;
      return {
        ...target,
        create: existing?.create,
        pageCount: target.pageCount && target.pageCount + otherSheets.length,
        sheets,
        upserts: allUpserts,
        deletes: allDeletes,
        attempted: existing?.attempted,
        revision,
        status: uploading ? 'uploading' : 'draft',
        lastError: existing?.lastError,
        updatedAt: Date.now(),
      };
    });
  }

  /** A folha pedida logo antes de o caderno fechar: entra no rascunho sem mexer no resto dele. */
  async saveSheet(target: SaveTarget, id: string, revision: number): Promise<void> {
    const base = (await this.store.getFileMeta(target.fileId))?.modifiedTime ?? target.baseModifiedTime;
    await this.store.updatePending(target.fileId, (existing) => {
      const now: PendingSave = existing ?? { ...target, sheets: [], baseModifiedTime: base, upserts: [], deletes: [], revision, status: 'draft', updatedAt: 0 };
      if (now.sheets?.includes(id)) return now;
      return { ...now, sheets: [...(now.sheets ?? []), id], pageCount: now.pageCount && now.pageCount + 1, revision, updatedAt: Date.now() };
    });
  }

  private ownedOf(fileId: string): Set<string> {
    let set = this.owned.get(fileId);
    if (!set) this.owned.set(fileId, (set = new Set()));
    return set;
  }

  /** Envia ao Drive o que estiver pendente para este arquivo. Um envio por vez por arquivo. */
  flush(fileId: string): Promise<FlushResult> {
    const previous = this.locks.get(fileId) ?? Promise.resolve();
    const run = previous.then(async () => {
      const result = await this.doFlush(fileId);
      if (this.locks.get(fileId) === run) this.locks.delete(fileId);
      this.tell((w) => w.done?.(fileId, result));
      return result;
    });
    this.locks.set(fileId, run);
    return run;
  }

  /** Envia todos os pendentes, um de cada vez, menos os que skip recusar. Para se faltar internet ou acesso. */
  async flushAll(skip: (fileId: string) => boolean = () => false): Promise<FlushResult[]> {
    const results: FlushResult[] = [];
    for (const id of await this.store.pendingIds()) {
      if (skip(id)) continue;
      const result = await this.flush(id);
      results.push(result);
      if (result.kind === 'error' && ['auth', 'offline'].includes(errorKind(result.error))) break;
    }
    return results;
  }

  /** Pega o que há para enviar e marca como "enviando". Sem mudanças, limpa o rascunho. */
  private take(fileId: string): Promise<PendingSave | undefined> {
    return this.store.updatePending(fileId, (p) => {
      if (!p || (!p.upserts.length && !p.deletes.length && !p.sheets?.length && !p.create)) return undefined;
      const attempted = [...new Set([...(p.attempted ?? []), ...[...p.upserts, ...p.deletes].map((a) => a.id)])];
      return { ...p, attempted, status: 'uploading', updatedAt: Date.now() };
    });
  }

  private async doFlush(fileId: string): Promise<FlushResult> {
    try {
      const first = await this.store.getPending(fileId);
      if (!first) return { kind: 'nothing' };
      const born = first.create && (await this.create(fileId, first.parentId));
      if (born) return born;
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const remote = await this.drive.getFile(fileId);
        if (remote.trashed) throw new TrashedError();
        this.guard.remember?.(fileId, remote.parents);
        await this.guard.assertInside(fileId);

        const pending = await this.take(fileId);
        if (!pending) return { kind: 'nothing' };
        const sent: Sent = { upserts: pending.upserts, deletes: pending.deletes, revision: pending.revision, sheets: pending.sheets };
        this.tell((w) => w.sending?.(fileId, sent));

        const result = await this.send(fileId, pending, sent, remote);
        if (result) return result;
      }
      throw new Error('O PDF está mudando no Drive agora mesmo. O app tenta de novo sozinho.');
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      try {
        await this.store.updatePending(fileId, (p) => p && { ...p, status: 'error', lastError: friendlyMessage(error), updatedAt: Date.now() });
      } catch {
        /* o rascunho continua como estava */
      }
      return { kind: 'error', error };
    }
  }

  /**
   * Cria no Drive um PDF que nasceu no aparelho, já com tudo o que foi escrito nele. O id é
   * reservado antes, então repetir nunca cria dois. null = ele já está lá (a resposta de uma
   * tentativa anterior se perdeu): o que falta segue pelo caminho de sempre.
   */
  private async create(fileId: string, parentId: string): Promise<FlushResult | null> {
    this.guard.remember?.(fileId, [parentId]);
    await this.guard.assertInside(fileId);
    const base = await this.store.getCachedFile(fileId);
    const pending = await this.take(fileId);
    if (!pending) return { kind: 'nothing' };
    if (!base) throw new Error('A cópia deste caderno não está mais neste aparelho.');
    const sent: Sent = { upserts: pending.upserts, deletes: pending.deletes, revision: pending.revision, sheets: pending.sheets };
    this.tell((w) => w.sending?.(fileId, sent));
    const { bytes, pageCount, missing } = await this.engine.apply(base.bytes, pending.upserts, pending.deletes, pending.sheets);
    if (missing) throw new MissingPagesError();
    const name = base.name ?? pending.name;
    const tried = pending.create?.name;
    if (!tried) await this.store.updatePending(fileId, (p) => p && { ...p, create: p.create && { ...p.create, name } });
    let file: DriveFile;
    try {
      file = await this.drive.createFile(name, parentId, bytes, pending.create?.notes, fileId);
    } catch (err) {
      if (!(err instanceof DriveHttpError) || err.status !== 409) throw err;
      // Já está lá, com o nome daquela vez. Se a troca falhar, a próxima tentativa passa aqui de novo.
      if (tried && tried !== name) await this.drive.updateLabel(fileId, { name });
      await this.store.updatePending(fileId, (p) => p && { ...p, create: undefined });
      return null;
    }
    // Mudou de nome aqui enquanto era criado lá.
    const wanted = async () => (await this.store.getFileMeta(fileId))?.name ?? file.name;
    if ((await wanted()) !== file.name) file = await this.drive.updateLabel(fileId, { name: await wanted() });
    // Sem o nome: o do aparelho pode ter mudado de novo agora mesmo, e é o que vale.
    await this.finish(fileId, { ...file, name: undefined }, bytes, pageCount, sent);
    if ((await wanted()) !== file.name) {
      file = await this.drive.updateLabel(fileId, { name: await wanted() });
      await this.store.patchFileMeta(fileId, { modifiedTime: file.modifiedTime });
    }
    return { kind: 'saved', file, merged: false, sent };
  }

  /** Uma tentativa de envio. null = o arquivo do Drive mudou no meio; é preciso recomeçar. */
  private async send(fileId: string, pending: PendingSave, sent: Sent, remote: DriveFile): Promise<FlushResult | null> {
    const changedRemotely = remote.modifiedTime !== pending.baseModifiedTime;
    // Sempre a versão mais nova do Drive (do aparelho, se for a mesma).
    const latest = (await this.cachedVersion(fileId, remote.modifiedTime)) ?? (await this.drive.download(fileId));
    const { bytes, pageCount, missing } = await this.engine.apply(latest, pending.upserts, pending.deletes, pending.sheets);

    if (missing || (changedRemotely && pending.pageCount !== undefined && pageCount !== pending.pageCount)) {
      // Páginas incluídas ou tiradas em outro lugar: as anotações cairiam na página errada.
      const base = await this.cachedVersion(fileId, pending.baseModifiedTime);
      const onBase = base && (await this.engine.apply(base, pending.upserts, pending.deletes, pending.sheets));
      // Nunca dá por enviado o que não coube em página nenhuma.
      if (onBase ? onBase.missing : missing) throw new MissingPagesError();
      const copyBytes = onBase ? onBase.bytes : bytes;
      const copy = await this.drive.createFile(conflictName(pending.name), pending.parentId, copyBytes);
      // O que mudou durante o envio segue para a cópia.
      await this.store.movePending(fileId, (p) =>
        p.revision === sent.revision
          ? undefined
          : { ...p, fileId: copy.id, name: copy.name, baseModifiedTime: copy.modifiedTime, status: 'draft', lastError: undefined },
      );
      await this.store
        .putCachedFile({ fileId: copy.id, name: copy.name, parentId: pending.parentId, modifiedTime: copy.modifiedTime, bytes: copyBytes })
        .catch(() => undefined);
      return { kind: 'conflict', file: copy, sent };
    }

    // Última conferência antes de gravar por cima.
    if ((await this.drive.getFile(fileId)).modifiedTime !== remote.modifiedTime) return null;
    const file = await this.drive.updateContent(fileId, bytes);
    await this.finish(fileId, file, bytes, pageCount, sent);

    const rescued = await this.rescueOverwritten(fileId, remote, file, bytes, pending, pageCount);
    if (!rescued) return { kind: 'saved', file, merged: changedRemotely, sent };
    await this.finish(fileId, rescued.file, rescued.bytes, pageCount, sent);
    return { kind: 'saved', file: rescued.file, merged: true, sent };
  }

  private async cachedVersion(fileId: string, modifiedTime: string): Promise<Uint8Array | null> {
    if ((await this.store.getFileMeta(fileId))?.modifiedTime !== modifiedTime) return null;
    const file = await this.store.getCachedFile(fileId);
    return file?.modifiedTime === modifiedTime ? file.bytes : null;
  }

  /**
   * Se nada mudou durante o envio, a cópia local some. Se mudou, ela continua, agora
   * sobre a versão nova do arquivo (aplicar de novo as mesmas mudanças não duplica
   * nada); o que foi enviado e apagado no meio tempo vira exclusão.
   */
  private finish(fileId: string, file: Omit<DriveFile, 'name'> & { name?: string }, bytes: Uint8Array, pageCount: number, sent: Sent): Promise<void> {
    return this.store.finishUpload({ fileId, name: file.name, parentId: file.parents?.[0], modifiedTime: file.modifiedTime, bytes }, (p) => {
      if (!p || p.revision === sent.revision) return undefined;
      const mentioned = new Set([...p.upserts, ...p.deletes].map((a) => a.id));
      const undone = sent.upserts.filter((a) => !mentioned.has(a.id)).map((a) => ({ id: a.id }));
      const sheets = p.sheets?.filter((id) => !sent.sheets?.includes(id)) ?? [];
      return {
        ...p,
        create: undefined,
        deletes: [...p.deletes, ...undone],
        baseModifiedTime: file.modifiedTime,
        sheets,
        pageCount: pageCount + sheets.length,
        attempted: undefined,
        status: 'draft',
        lastError: undefined,
        updatedAt: Date.now(),
      };
    });
  }

  /**
   * Outro aparelho pode ter enviado bem entre a última conferência e o nosso envio, e o
   * nosso ter ficado por cima. O Drive guarda as versões: se houver uma no meio, traz de
   * volta o que ela tinha de novo. Se falhar, a versão continua no histórico do Drive.
   */
  private async rescueOverwritten(fileId: string, before: DriveFile, mine: DriveFile, bytes: Uint8Array, pending: PendingSave, pageCount: number) {
    if (!before.headRevisionId || !mine.headRevisionId) return null;
    try {
      const revisions = await this.drive.listRevisions(fileId);
      const from = revisions.indexOf(before.headRevisionId);
      const to = revisions.indexOf(mine.headRevisionId);
      if (from < 0 || to - from < 2) return null;
      const theirs = await this.drive.downloadRevision(fileId, revisions[to - 1]);
      if ((await this.engine.apply(theirs.slice(), [], [])).pageCount !== pageCount) {
        await this.drive.createFile(conflictName(pending.name), pending.parentId, theirs);
        return null;
      }
      const old = byId(await this.engine.extract(await this.drive.downloadRevision(fileId, before.headRevisionId)));
      const now = byId(await this.engine.extract(theirs));
      const touched = new Set([...pending.upserts, ...pending.deletes].map((a) => a.id));
      const upserts = [...now.values()].filter((a) => !touched.has(a.id) && JSON.stringify(old.get(a.id)) !== JSON.stringify(a));
      const deletes = [...old.keys()].filter((id) => !touched.has(id) && !now.has(id)).map((id) => ({ id }));
      if (!upserts.length && !deletes.length) return null;
      const merged = await this.engine.apply(bytes.slice(), upserts, deletes);
      return { file: await this.drive.updateContent(fileId, merged.bytes), bytes: merged.bytes };
    } catch (err) {
      console.warn('Não deu para conferir versões simultâneas no Drive', err);
      return null;
    }
  }
}

/** Só as anotações do próprio app: as de outros programas não têm um id estável. */
const byId = (found: ExtractedAnnotation[]) => new Map(found.filter((f) => !f.annotation.foreign).map((f) => [f.annotation.id, f.annotation]));
