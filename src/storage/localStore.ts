/**
 * Armazenamento no próprio aparelho (IndexedDB): pastas escolhidas, posição de
 * leitura, PDFs recentes e alterações ainda não enviadas ao Drive.
 */
import { openDB, type IDBPDatabase } from 'idb';

import type { Annotation } from '../annotations/model';
import type { WriteMode } from '../annotations/pdfAnnotations';
import { RECENT_CACHE_LIMIT } from '../config';

export type RootFolder = { id: string; name: string };

export type ViewState = {
  page: number;
  zoom: number;
  offsetInPage: number;
  updatedAt: number;
  /** Total de páginas, para mostrar o progresso de leitura na biblioteca. */
  pageCount?: number;
  /** Página mais adiantada já alcançada. */
  furthestPage?: number;
};

/** Um PDF aberto recentemente ou favoritado (para Recentes e Favoritos). */
export type FileRef = {
  id: string;
  name: string;
  parentId: string;
  modifiedTime: string;
  thumbnailLink?: string;
  size?: number;
  openedAt?: number;
  /** Pasta escolhida (do app) onde o PDF está: dá a cor da lombada. */
  rootId?: string;
  /** Caminho das pastas, para mostrar no topo do editor. */
  path?: string[];
};

/** Cor e ícone escolhidos para uma pasta (só no app). */
export type FolderStyle = { color: string; icon: string };

export type CachedFile = { fileId: string; modifiedTime: string; bytes: Uint8Array; lastOpened: number };

export type PendingStatus = 'draft' | 'uploading' | 'error';

/** Alterações de um PDF que ainda não chegaram ao Drive. É a cópia de segurança local. */
export type PendingSave = {
  fileId: string;
  name: string;
  parentId: string;
  /** Versão do Drive sobre a qual as anotações foram feitas. */
  baseModifiedTime: string;
  /** Conjunto completo de anotações do app neste PDF (ou só as novas, no modo append). */
  annotations: Annotation[];
  mode: WriteMode;
  /** Sobe a cada mudança; se mudou durante um envio, a cópia local continua. */
  revision: number;
  status: PendingStatus;
  lastError?: string;
  updatedAt: number;
};

const DB_NAME = 'estudo';
const DB_VERSION = 1;

export class LocalStore {
  private constructor(private db: IDBPDatabase) {}

  static async open(name = DB_NAME): Promise<LocalStore> {
    const db = await openDB(name, DB_VERSION, {
      upgrade(db) {
        db.createObjectStore('kv');
        db.createObjectStore('view');
        db.createObjectStore('files', { keyPath: 'fileId' });
        db.createObjectStore('pending', { keyPath: 'fileId' });
      },
    });
    return new LocalStore(db);
  }

  close() {
    this.db.close();
  }

  async getRoots(): Promise<RootFolder[]> {
    return ((await this.db.get('kv', 'roots')) as RootFolder[] | undefined) ?? [];
  }

  async setRoots(roots: RootFolder[]): Promise<void> {
    await this.db.put('kv', roots, 'roots');
  }

  async getSetting<T>(key: string, fallback: T): Promise<T> {
    return ((await this.db.get('kv', `setting:${key}`)) as T | undefined) ?? fallback;
  }

  async setSetting<T>(key: string, value: T): Promise<void> {
    await this.db.put('kv', value, `setting:${key}`);
  }

  async getView(fileId: string): Promise<ViewState | undefined> {
    return (await this.db.get('view', fileId)) as ViewState | undefined;
  }

  async setView(fileId: string, view: ViewState): Promise<void> {
    await this.db.put('view', view, fileId);
  }

  async getCachedFile(fileId: string): Promise<CachedFile | undefined> {
    return (await this.db.get('files', fileId)) as CachedFile | undefined;
  }

  /** Guarda um PDF recente; mantém só os últimos RECENT_CACHE_LIMIT (sem apagar os que têm envio pendente). */
  async putCachedFile(file: Omit<CachedFile, 'lastOpened'>): Promise<void> {
    await this.db.put('files', { ...file, lastOpened: Date.now() });
    const all = (await this.db.getAll('files')) as CachedFile[];
    if (all.length <= RECENT_CACHE_LIMIT) return;
    const pendingIds = new Set((await this.listPending()).map((p) => p.fileId));
    const removable = all
      .filter((f) => !pendingIds.has(f.fileId))
      .sort((a, b) => a.lastOpened - b.lastOpened);
    for (const f of removable.slice(0, all.length - RECENT_CACHE_LIMIT)) {
      await this.db.delete('files', f.fileId);
    }
  }

  async getPending(fileId: string): Promise<PendingSave | undefined> {
    return migratePending((await this.db.get('pending', fileId)) as PendingSave | LegacyPending | undefined);
  }

  async putPending(save: PendingSave): Promise<void> {
    await this.db.put('pending', save);
  }

  async deletePending(fileId: string): Promise<void> {
    await this.db.delete('pending', fileId);
  }

  async listPending(): Promise<PendingSave[]> {
    return ((await this.db.getAll('pending')) as (PendingSave | LegacyPending)[]).map((p) => migratePending(p)!);
  }

  // ----- Biblioteca: recentes, favoritos, estilos das pastas -----

  async getRecents(): Promise<FileRef[]> {
    return ((await this.db.get('kv', 'recents')) as FileRef[] | undefined) ?? [];
  }

  async touchRecent(file: FileRef): Promise<void> {
    const list = (await this.getRecents()).filter((f) => f.id !== file.id);
    list.unshift({ ...file, openedAt: Date.now() });
    await this.db.put('kv', list.slice(0, 30), 'recents');
  }

  async getFavorites(): Promise<FileRef[]> {
    return ((await this.db.get('kv', 'favorites')) as FileRef[] | undefined) ?? [];
  }

  async toggleFavorite(file: FileRef): Promise<boolean> {
    const list = await this.getFavorites();
    const exists = list.some((f) => f.id === file.id);
    const next = exists ? list.filter((f) => f.id !== file.id) : [file, ...list];
    await this.db.put('kv', next, 'favorites');
    return !exists;
  }

  async getFolderStyles(): Promise<Record<string, FolderStyle>> {
    return ((await this.db.get('kv', 'folderStyles')) as Record<string, FolderStyle> | undefined) ?? {};
  }

  async setFolderStyle(folderId: string, style: FolderStyle): Promise<void> {
    const all = await this.getFolderStyles();
    all[folderId] = style;
    await this.db.put('kv', all, 'folderStyles');
  }

  async getAllViews(): Promise<Record<string, ViewState>> {
    const keys = (await this.db.getAllKeys('view')) as string[];
    const values = (await this.db.getAll('view')) as ViewState[];
    return Object.fromEntries(keys.map((k, i) => [k, values[i]]));
  }
}

/** Formato da etapa 1: só traços de caneta novos. */
type LegacyPending = Omit<PendingSave, 'annotations' | 'mode' | 'revision'> & {
  strokes: { id: string; page: number; color: string; width: number; points: { x: number; y: number; pressure: number }[]; createdAt: number }[];
};

function migratePending(p: PendingSave | LegacyPending | undefined): PendingSave | undefined {
  if (!p) return undefined;
  if ('annotations' in p) return p;
  const { strokes, ...rest } = p;
  return {
    ...rest,
    annotations: strokes.map((s) => ({ ...s, kind: 'ink', tool: 'pen' }) as Annotation),
    mode: 'append',
    revision: 1,
  };
}
