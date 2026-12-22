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

export type LibraryEntry =
  | { kind: 'folder'; id: string; name: string }
  | { kind: 'pdf'; id: string; name: string; parentId: string; modifiedTime: string; size?: number; thumbnailLink?: string };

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
