/**
 * Camada de repositório: a única porta entre as telas e a origem dos arquivos.
 *
 * Hoje ela espelha as pastas do Google Drive escolhidas pelo usuário. Se a
 * organização mudar no futuro (etiquetas, cadernos próprios), muda só aqui.
 */
import { FOLDER_MIME, type DriveClient, type DriveFile } from '../drive/driveClient';
import type { LocalStore, PendingSave, RootFolder } from '../storage/localStore';
import { TrashedError } from '../sync/errors';
import { OutOfScopeError, ScopeGuard } from './scopeGuard';

export class SameNameError extends Error {
  constructor() {
    super('Já existe algo com esse nome aqui. Escolha outro.');
    this.name = 'SameNameError';
  }
}

export type LibraryEntry =
  | { kind: 'folder'; id: string; name: string }
  | { kind: 'pdf'; id: string; name: string; parentId: string; modifiedTime: string; size?: number; thumbnailLink?: string; /** Caderno: a cor da capa. */ book?: string };

/** Onde a cor da capa fica anotada no arquivo do Drive. */
const BOOK_KEY = 'acantoCapa';
const bookOf = (f: DriveFile) => (/^#[0-9a-f]{6}$/i.test(f.appProperties?.[BOOK_KEY] ?? '') ? f.appProperties![BOOK_KEY] : undefined);

export type OpenedPdf = {
  id: string;
  name: string;
  parentId: string;
  modifiedTime: string;
  bytes: Uint8Array;
  fromCache: boolean;
  pageSizes?: { width: number; height: number }[];
};

function toEntry(f: DriveFile, parentId: string): LibraryEntry {
  if (f.mimeType === FOLDER_MIME) return { kind: 'folder', id: f.id, name: f.name };
  return {
    kind: 'pdf',
    id: f.id,
    name: f.name,
    parentId,
    modifiedTime: f.modifiedTime,
    size: f.size ? Number(f.size) : undefined,
    thumbnailLink: f.thumbnailLink,
    book: bookOf(f),
  };
}

export class LibraryRepository {
  readonly guard: ScopeGuard;
  private thumbUrls = new Map<string, string>();

  constructor(
    private drive: DriveClient,
    private store: LocalStore,
  ) {
    this.guard = new ScopeGuard(drive, async () => (await store.getRoots()).map((r) => r.id), store);
  }

  roots(): Promise<RootFolder[]> {
    return this.store.getRoots();
  }

  async addRoot(folder: RootFolder): Promise<void> {
    const roots = await this.store.getRoots();
    if (roots.some((r) => r.id === folder.id)) return;
    await this.store.setRoots([...roots, folder]);
  }

  /** Tira a pasta do app. Não mexe em nada no Drive. */
  async removeRoot(folderId: string): Promise<void> {
    const roots = await this.store.getRoots();
    await this.store.setRoots(roots.filter((r) => r.id !== folderId));
  }

  /** Conteúdo atual de uma pasta no Drive (só dentro das escolhidas). Guarda o resultado no aparelho. */
  async list(folderId: string): Promise<LibraryEntry[]> {
    const roots = await this.store.getRoots();
    if (!roots.some((r) => r.id === folderId)) await this.guard.assertInside(folderId);
    const files = await this.drive.listChildren(folderId);
    for (const f of files) this.guard.remember(f.id, f.parents ?? [folderId], false);
    const entries = files.map((f) => toEntry(f, folderId));
    await this.store.putList(folderId, entries).catch(() => undefined);
    return entries;
  }

  /** Só mexe numa pasta escolhida ou no que está dentro dela. */
  private async assertManageable(id: string): Promise<void> {
    const roots = await this.store.getRoots();
    if (!roots.some((r) => r.id === id)) await this.guard.assertInside(id);
  }

  /** Cria uma pasta no Drive, dentro de uma das escolhidas. */
  async createFolder(name: string, parentId: string): Promise<{ id: string; name: string }> {
    await this.assertManageable(parentId);
    await this.assertFree(name, parentId);
    const made = await this.drive.createFolder(name, parentId);
    this.guard.remember(made.id, made.parents ?? [parentId]);
    await this.list(parentId).catch(() => undefined);
    return { id: made.id, name: made.name };
  }

  /** Grava um PDF novo no Drive, dentro de uma das pastas escolhidas, e já o deixa no aparelho. book: cor da capa, se for um caderno. */
  async createPdf(wanted: string, parentId: string, bytes: Uint8Array, book?: string): Promise<Extract<LibraryEntry, { kind: 'pdf' }>> {
    await this.assertManageable(parentId);
    const name = /\.pdf$/i.test(wanted) ? wanted : `${wanted}.pdf`;
    await this.assertFree(name, parentId, undefined, false);
    const made = await this.drive.createFile(name, parentId, bytes, book ? { [BOOK_KEY]: book } : undefined);
    this.guard.remember(made.id, made.parents ?? [parentId]);
    await this.keep({ id: made.id, name, parentId, modifiedTime: made.modifiedTime, bytes, fromCache: false }, undefined);
    await this.list(parentId).catch(() => undefined);
    return { kind: 'pdf', id: made.id, name, parentId, modifiedTime: made.modifiedTime, size: bytes.byteLength, book };
  }

  /** Troca o nome no Drive e em tudo o que o aparelho guarda. PDFs continuam terminando em ".pdf". */
  async rename(entry: { kind: 'folder' | 'pdf'; id: string }, wanted: string): Promise<string> {
    await this.assertManageable(entry.id);
    const now = await this.drive.getFile(entry.id);
    const name = entry.kind === 'pdf' && !/\.pdf$/i.test(wanted) ? `${wanted}.pdf` : wanted;
    if (name !== now.name) {
      const parent = now.parents?.[0];
      if (entry.kind === 'folder' && parent) await this.assertFree(name, parent, entry.id);
      await this.drive.updateLabel(entry.id, { name });
    }
    await this.store.renameEverywhere(entry.id, name);
    return name;
  }

  /** O Drive aceita nomes iguais, mas aqui elas ficariam sem como distinguir. */
  private async assertFree(name: string, parentId: string, except?: string, foldersOnly = true): Promise<void> {
    const same = (s: string) => s.trim().toLocaleLowerCase('pt-BR');
    const there = await this.drive.listChildren(parentId, { foldersOnly });
    if (there.some((f) => f.id !== except && same(f.name) === same(name))) throw new SameNameError();
  }

  /** Cor da pasta também no Drive. */
  async paintFolder(id: string, color: string): Promise<void> {
    await this.assertManageable(id);
    await this.drive.updateLabel(id, { folderColorRgb: color });
  }

  /** O que a pasta tinha da última vez (sem internet). null = nunca foi vista neste aparelho. */
  async listCached(folderId: string): Promise<LibraryEntry[] | null> {
    const roots = await this.store.getRoots();
    if (!roots.some((r) => r.id === folderId) && !(await this.guard.isInsideLocally(folderId))) return null;
    return (await this.store.getList<LibraryEntry>(folderId)) ?? null;
  }

  /** Nome de uma pasta, para o usuário poder adicioná-la de novo. */
  async folder(id: string): Promise<RootFolder> {
    return { id, name: (await this.drive.getFile(id)).name };
  }

  /** Só pastas, em qualquer lugar do Drive: usado na tela de escolher pastas. */
  async browseFolders(folderId: string): Promise<{ id: string; name: string }[]> {
    const files = await this.drive.listChildren(folderId, { foldersOnly: true });
    return files.map((f) => ({ id: f.id, name: f.name }));
  }

  /** Dados atuais do arquivo no Drive (sem baixar), para saber se chegou versão nova. */
  async peek(fileId: string): Promise<DriveFile> {
    const meta = await this.drive.getFile(fileId);
    this.guard.remember(fileId, meta.parents);
    await this.guard.assertInside(fileId);
    if (meta.trashed) throw new TrashedError();
    return meta;
  }

  /** Baixa a versão atual, sem guardar no aparelho. */
  async download(meta: DriveFile): Promise<OpenedPdf> {
    await this.guard.assertInside(meta.id);
    const bytes = await this.drive.download(meta.id);
    return { id: meta.id, name: meta.name, parentId: meta.parents?.[0] ?? '', modifiedTime: meta.modifiedTime, bytes, fromCache: false };
  }

  /**
   * Abre a cópia guardada no aparelho, junto com as mudanças ainda não enviadas, sem
   * usar a internet. null = não está guardado (ou não dá para saber se pode abrir).
   */
  async openLocal(fileId: string): Promise<{ pdf: OpenedPdf; pending?: PendingSave } | null> {
    let allowed = await this.guard.isInsideLocally(fileId);
    if (allowed === null) {
      // PDFs guardados antes desta versão: vale a pasta de onde foram abertos.
      const roots = new Set((await this.store.getRoots()).map((r) => r.id));
      const recent = (await this.store.getRecents()).find((r) => r.id === fileId);
      allowed = !!recent?.rootId && roots.has(recent.rootId);
      if (!allowed) return null;
    }
    if (!allowed) throw new OutOfScopeError();
    const { file, pending } = await this.store.readForOpen(fileId);
    if (!file) return null;
    void this.store.patchFileMeta(fileId, { lastOpened: Date.now() });
    const { name = pending?.name ?? '', parentId = pending?.parentId ?? '', modifiedTime, bytes, pageSizes } = file;
    return { pdf: { id: fileId, name, parentId, modifiedTime, bytes, fromCache: true, pageSizes }, pending };
  }

  /** Abre a versão mais nova do Drive: usa a cópia do aparelho se for a mesma. */
  async open(fileId: string): Promise<OpenedPdf> {
    const meta = await this.peek(fileId);
    const parentId = meta.parents?.[0] ?? '';
    const known = await this.store.getFileMeta(fileId);
    const cached = known?.modifiedTime === meta.modifiedTime ? await this.store.getCachedFile(fileId) : undefined;
    if (cached) {
      void this.store.patchFileMeta(fileId, { lastOpened: Date.now(), name: meta.name, parentId });
      const { modifiedTime, bytes, pageSizes } = cached;
      return { id: fileId, name: meta.name, parentId, modifiedTime, bytes, fromCache: true, pageSizes };
    }
    const opened = await this.download(meta);
    await this.keep(opened, known?.modifiedTime);
    return opened;
  }

  /**
   * Guarda no aparelho um PDF baixado, se a cópia daqui ainda for a de antes do download
   * (expected). stale = outra versão entrou no meio e foi mantida; full = falta espaço.
   */
  async keep(pdf: OpenedPdf, expected: string | undefined, unlessPending = false): Promise<'kept' | 'stale' | 'full'> {
    const { id: fileId, name, parentId, modifiedTime, bytes, pageSizes } = pdf;
    try {
      const kept = await this.store.putDownloaded({ fileId, name, parentId, modifiedTime, bytes, pageSizes }, expected, unlessPending);
      return kept ? 'kept' : 'stale';
    } catch (err) {
      console.warn('Não deu para guardar o PDF no aparelho', err);
      return 'full';
    }
  }

  /** Capa guardada no aparelho (feita quando o PDF é aberto), ou null. */
  async thumb(entry: { id: string }): Promise<string | null> {
    const known = this.thumbUrls.get(entry.id);
    if (known) return known;
    const saved = await this.store.getThumb(entry.id).catch(() => undefined);
    if (!saved) return null;
    // Outra chamada pode ter criado o endereço enquanto esta lia o banco.
    const url = this.thumbUrls.get(entry.id) ?? URL.createObjectURL(saved.blob);
    this.thumbUrls.set(entry.id, url);
    return url;
  }
}
