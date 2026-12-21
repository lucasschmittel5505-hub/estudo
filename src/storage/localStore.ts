/**
 * Armazenamento no próprio aparelho (IndexedDB): pastas escolhidas, posição de
 * leitura, PDFs recentes e alterações ainda não enviadas ao Drive.
 */
import { openDB, type IDBPDatabase } from 'idb';

import type { Stroke } from '../annotations/model';
import { RECENT_CACHE_LIMIT } from '../config';

export type RootFolder = { id: string; name: string };

export type ViewState = { page: number; zoom: number; offsetInPage: number; updatedAt: number };

export type CachedFile = { fileId: string; modifiedTime: string; bytes: Uint8Array; lastOpened: number };

export type PendingStatus = 'draft' | 'uploading' | 'error';

/** Alterações de um PDF que ainda não chegaram ao Drive. É a cópia de segurança local. */
export type PendingSave = {
  fileId: string;
  name: string;
  parentId: string;
  /** Versão do Drive sobre a qual as anotações foram feitas. */
  baseModifiedTime: string;
  strokes: Stroke[];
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
    return (await this.db.get('pending', fileId)) as PendingSave | undefined;
  }

  async putPending(save: PendingSave): Promise<void> {
    await this.db.put('pending', save);
  }

  async deletePending(fileId: string): Promise<void> {
    await this.db.delete('pending', fileId);
  }

  async listPending(): Promise<PendingSave[]> {
    return (await this.db.getAll('pending')) as PendingSave[];
  }
}
