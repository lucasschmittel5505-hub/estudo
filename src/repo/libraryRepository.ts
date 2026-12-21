/**
 * Camada de repositório: a única porta entre as telas e a origem dos arquivos.
 *
 * Hoje ela espelha as pastas do Google Drive escolhidas pelo usuário. Se a
 * organização mudar no futuro (etiquetas, cadernos próprios), muda só aqui.
 */
import { FOLDER_MIME, type DriveClient, type DriveFile } from '../drive/driveClient';
import type { LocalStore, RootFolder } from '../storage/localStore';
import { ScopeGuard } from './scopeGuard';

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

  constructor(
    private drive: DriveClient,
    private store: LocalStore,
  ) {
    this.guard = new ScopeGuard(drive, async () => (await store.getRoots()).map((r) => r.id));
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

  /** Conteúdo de uma pasta da biblioteca (só dentro das pastas escolhidas). */
  async list(folderId: string): Promise<LibraryEntry[]> {
    const roots = await this.store.getRoots();
    if (!roots.some((r) => r.id === folderId)) await this.guard.assertInside(folderId);
    const files = await this.drive.listChildren(folderId);
    for (const f of files) this.guard.remember(f.id, f.parents ?? [folderId]);
    return files.map((f) => toEntry(f, folderId));
  }

  /** Só pastas, em qualquer lugar do Drive: usado na tela de escolher pastas. */
  async browseFolders(folderId: string): Promise<{ id: string; name: string }[]> {
    const files = await this.drive.listChildren(folderId, { foldersOnly: true });
    return files.map((f) => ({ id: f.id, name: f.name }));
  }

  /** Abre um PDF: usa a cópia do aparelho se ela for a versão mais recente. */
  /** Dados atuais do arquivo no Drive (sem baixar), para saber se chegou versão nova. */
  async peek(fileId: string) {
    await this.guard.assertInside(fileId);
    return this.drive.getFile(fileId);
  }

  async open(fileId: string): Promise<OpenedPdf> {
    await this.guard.assertInside(fileId);
    const meta = await this.drive.getFile(fileId);
    const parentId = meta.parents?.[0] ?? '';
    const cached = await this.store.getCachedFile(fileId);
    if (cached && cached.modifiedTime === meta.modifiedTime) {
      await this.store.putCachedFile(cached);
      return { id: fileId, name: meta.name, parentId, modifiedTime: meta.modifiedTime, bytes: cached.bytes, fromCache: true };
    }
    const bytes = await this.drive.download(fileId);
    await this.store.putCachedFile({ fileId, modifiedTime: meta.modifiedTime, bytes });
    return { id: fileId, name: meta.name, parentId, modifiedTime: meta.modifiedTime, bytes, fromCache: false };
  }
}
