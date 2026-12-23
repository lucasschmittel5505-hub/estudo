/**
 * Armazenamento no próprio aparelho (IndexedDB): pastas escolhidas, posição de
 * leitura, PDFs recentes e alterações ainda não enviadas ao Drive.
 */
import { openDB, type IDBPDatabase, type IDBPTransaction } from 'idb';

import type { Annotation } from '../annotations/model';
import type { DeleteRef, ExtractedAnnotation } from '../annotations/pdfAnnotations';

export type RootFolder = { id: string; name: string };

export type ViewState = {
  page: number;
  zoom: number;
  offsetInPage: number;
  /** Posição horizontal com zoom, em parte da largura do conteúdo (0 a 1). */
  offsetX?: number;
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
  /** Caderno: a cor da capa. */
  book?: string;
  size?: number;
  openedAt?: number;
  /** Pasta escolhida (do app) onde o PDF está: dá a cor da lombada. */
  rootId?: string;
  /** Caminho das pastas, para mostrar no topo do editor. */
  path?: string[];
};

/** Dados de um PDF guardado no aparelho, separados dos bytes (que são pesados). */
export type FileMeta = {
  fileId: string;
  modifiedTime: string;
  size: number;
  lastOpened: number;
  name?: string;
  parentId?: string;
  /** Tamanho de cada página, para abrir PDFs longos na hora. */
  pageSizes?: { width: number; height: number }[];
};

export type CachedFile = FileMeta & { bytes: Uint8Array };

export type NewCachedFile = Pick<CachedFile, 'fileId' | 'modifiedTime' | 'bytes'> & Partial<Pick<FileMeta, 'name' | 'parentId' | 'pageSizes'>>;

/** Capa do PDF, guardada pequena no aparelho. */
export type Thumb = { fileId: string; blob: Blob };

export type PendingStatus = 'draft' | 'uploading' | 'error';

/**
 * Alterações de um PDF que ainda não chegaram ao Drive. É a cópia de segurança local.
 * Guarda só o que mudou (e não o arquivo inteiro), para poder ser aplicado por cima
 * da versão mais nova do Drive, juntando com o que foi feito em outro aparelho.
 */
export type PendingSave = {
  fileId: string;
  name: string;
  parentId: string;
  /** Versão do Drive sobre a qual as anotações foram feitas. */
  baseModifiedTime: string;
  /** Número de páginas dessa versão: se mudar no Drive, não dá para juntar. */
  pageCount?: number;
  /**
   * O PDF nasceu aqui e ainda não existe no Drive: notes são as anotações do app sobre ele;
   * name, o nome da primeira tentativa de criar (que pode ter chegado sem confirmação).
   */
  create?: { notes?: Record<string, string>; name?: string };
  /** Folhas acrescentadas ao caderno (ids). pageCount já conta com elas. */
  sheets?: string[];
  /** Anotações criadas ou alteradas. */
  upserts: Annotation[];
  /** Anotações apagadas. */
  deletes: DeleteRef[];
  /**
   * Ids que já foram enviados alguma vez sem confirmação. Podem estar ou não no Drive:
   * enquanto não houver um envio confirmado, vão sempre junto (como mudança ou exclusão).
   */
  attempted?: string[];
  /** Sobe a cada mudança; se mudou durante um envio, a cópia local continua. */
  revision: number;
  status: PendingStatus;
  lastError?: string;
  updatedAt: number;
};

type ReadNotes = { version: string; size: number; app: string; found: ExtractedAnnotation[] };
const readKey = (fileId: string) => `lidas:${fileId}`;

const DB_NAME = 'estudo';
const DB_VERSION = 2;

/** O que mudou no armazenamento: envios pendentes ou PDFs guardados. */
export type StoreTopic = 'pending' | 'files';

const isQuota = (err: unknown) => err instanceof Error && /quota/i.test(`${err.name} ${err.message}`);
/** O Safari às vezes derruba a conexão com o banco quando o app fica em segundo plano. */
const isConnectionLost = (err: unknown) =>
  err instanceof Error && (err.name === 'InvalidStateError' || /connection|database server/i.test(err.message));

function openDatabase(name: string) {
  return openDB(name, DB_VERSION, {
    async upgrade(db, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        db.createObjectStore('kv');
        db.createObjectStore('view');
        db.createObjectStore('files', { keyPath: 'fileId' });
        db.createObjectStore('pending', { keyPath: 'fileId' });
      }
      if (oldVersion < 2) {
        const meta = db.createObjectStore('fileMeta', { keyPath: 'fileId' });
        db.createObjectStore('lists');
        db.createObjectStore('parents');
        db.createObjectStore('thumbs', { keyPath: 'fileId' });
        // Os PDFs já guardados ficam onde estão; só os dados deles são copiados (um por vez).
        let cursor = await tx.objectStore('files').openCursor();
        while (cursor) {
          const { fileId, modifiedTime, bytes, lastOpened } = cursor.value as CachedFile;
          await meta.put({ fileId, modifiedTime, lastOpened: lastOpened ?? 0, size: bytes.byteLength } satisfies FileMeta);
          cursor = await cursor.continue();
        }
      }
    },
  });
}

export class LocalStore {
  private listeners = new Set<(topic: StoreTopic) => void>();
  /** Posições já lidas ou gravadas: trocar de aba não espera o banco, que pode estar ocupado com um PDF grande. */
  private views = new Map<string, ViewState>();
  /** Libera espaço (descarta PDFs menos usados) quando o aparelho enche. Devolve se liberou algo. */
  makeRoom: (() => Promise<boolean>) | null = null;

  private constructor(
    private name: string,
    private db: IDBPDatabase,
  ) {}

  static async open(name = DB_NAME): Promise<LocalStore> {
    return new LocalStore(name, await openDatabase(name));
  }

  close() {
    this.db.close();
  }

  onChange(fn: (topic: StoreTopic) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(topic: StoreTopic) {
    this.listeners.forEach((fn) => fn(topic));
  }

  /**
   * Executa no banco; se a conexão tiver caído, reabre e tenta de novo; se faltar
   * espaço, libera cópias descartáveis e tenta de novo.
   */
  private async run<T>(fn: (db: IDBPDatabase) => Promise<T>): Promise<T> {
    try {
      return await fn(this.db);
    } catch (err) {
      if (isConnectionLost(err)) this.db = await openDatabase(this.name);
      else if (!isQuota(err) || !(await this.makeRoom?.())) throw err;
      return fn(this.db);
    }
  }

  async getRoots(): Promise<RootFolder[]> {
    return ((await this.run((db) => db.get('kv', 'roots'))) as RootFolder[] | undefined) ?? [];
  }

  async setRoots(roots: RootFolder[]): Promise<void> {
    await this.run((db) => db.put('kv', roots, 'roots'));
  }

  async getSetting<T>(key: string, fallback: T): Promise<T> {
    return ((await this.run((db) => db.get('kv', `setting:${key}`))) as T | undefined) ?? fallback;
  }

  async setSetting<T>(key: string, value: T): Promise<void> {
    await this.run((db) => db.put('kv', value, `setting:${key}`));
  }

  /** A posição, se já é conhecida nesta sessão do app (sem esperar o banco). */
  knownView = (fileId: string): ViewState | undefined => this.views.get(fileId);

  async getView(fileId: string): Promise<ViewState | undefined> {
    const known = this.views.get(fileId);
    if (known) return known;
    const saved = (await this.run((db) => db.get('view', fileId))) as ViewState | undefined;
    // Uma posição mais nova pode ter sido gravada enquanto esta era lida.
    if (saved && !this.views.has(fileId)) this.views.set(fileId, saved);
    return this.views.get(fileId);
  }

  async setView(fileId: string, view: ViewState): Promise<void> {
    this.views.set(fileId, view);
    await this.run((db) => db.put('view', view, fileId));
  }

  // ----- Páginas marcadas -----

  getPageMarks(fileId: string): Promise<number[]> {
    return this.getSetting<number[]>(`paginas.${fileId}`, []);
  }

  /** Marca ou desmarca. Devolve as que ficaram, em ordem. */
  async togglePageMark(fileId: string, page: number): Promise<number[]> {
    const now = await this.getPageMarks(fileId);
    const next = now.includes(page) ? now.filter((p) => p !== page) : [...now, page].sort((a, b) => a - b);
    await this.setSetting(`paginas.${fileId}`, next);
    return next;
  }

  // ----- PDFs guardados no aparelho -----

  getFileMeta(fileId: string): Promise<FileMeta | undefined> {
    return this.run((db) => db.get('fileMeta', fileId) as Promise<FileMeta | undefined>);
  }

  listFileMeta(): Promise<FileMeta[]> {
    return this.run((db) => db.getAll('fileMeta') as Promise<FileMeta[]>);
  }

  getCachedFile(fileId: string): Promise<CachedFile | undefined> {
    return this.readForOpen(fileId).then((r) => r.file);
  }

  /** O PDF guardado e as mudanças não enviadas, lidos no mesmo instante. */
  readForOpen(fileId: string): Promise<{ file?: CachedFile; pending?: PendingSave }> {
    return this.run(async (db) => {
      const tx = db.transaction(['files', 'fileMeta', 'pending']);
      const [data, meta, pending] = await Promise.all([
        tx.objectStore('files').get(fileId) as Promise<{ bytes: Uint8Array } | undefined>,
        tx.objectStore('fileMeta').get(fileId) as Promise<FileMeta | undefined>,
        tx.objectStore('pending').get(fileId) as Promise<PendingSave | OldPending | undefined>,
      ]);
      return { file: data && meta ? { ...meta, bytes: data.bytes } : undefined, pending: migratePending(pending) };
    });
  }

  /**
   * As anotações já lidas desta versão do arquivo, para não reler o PDF inteiro a cada
   * abertura. Vale só para os mesmos bytes (versão e tamanho) e para a mesma versão do app.
   */
  async getRead(fileId: string, version: string, size: number): Promise<ExtractedAnnotation[] | null> {
    const kept = (await this.run((db) => db.get('kv', readKey(fileId)))) as ReadNotes | undefined;
    return kept?.version === version && kept.size === size && kept.app === __APP_VERSION__ ? kept.found : null;
  }

  async putRead(fileId: string, version: string, size: number, found: ExtractedAnnotation[]): Promise<void> {
    await this.run((db) => db.put('kv', { version, size, app: __APP_VERSION__, found } satisfies ReadNotes, readKey(fileId)));
  }

  /** Guarda um PDF. Com keepPages, os tamanhos das páginas já conhecidos continuam valendo. */
  async putCachedFile(file: NewCachedFile, keepPages = false): Promise<void> {
    await this.writeFile(file, keepPages, ['files', 'fileMeta'], () => undefined);
    this.emit('files');
  }

  /**
   * Guarda um PDF baixado, só se a cópia do aparelho ainda for a de quando o download
   * começou (expected): um envio pode ter guardado uma mais nova no meio. Compara a versão,
   * e não a data, porque outros programas podem gravar no Drive com data antiga.
   */
  async putDownloaded(file: NewCachedFile, expected: string | undefined, unlessPending = false): Promise<boolean> {
    const written = await this.writeFile(
      file,
      false,
      ['files', 'fileMeta', 'pending'],
      () => undefined,
      async (tx, old) => old?.modifiedTime === expected && !(unlessPending && (await tx.objectStore('pending').getKey(file.fileId))),
    );
    if (written) this.emit('files');
    return written;
  }

  private writeFile(
    file: NewCachedFile,
    keepPages: boolean,
    stores: string[],
    also: (tx: IDBPTransaction<unknown, string[], 'readwrite'>) => unknown,
    allowed: (tx: IDBPTransaction<unknown, string[], 'readwrite'>, old: FileMeta | undefined) => Promise<boolean> = async () => true,
  ): Promise<boolean> {
    return this.run(async (db) => {
      const tx = db.transaction(stores, 'readwrite');
      const work = async () => {
        const old = (await tx.objectStore('fileMeta').get(file.fileId)) as FileMeta | undefined;
        if (!(await allowed(tx, old))) return false;
        const { fileId, modifiedTime, bytes } = file;
        const meta: FileMeta = {
          fileId,
          modifiedTime,
          size: bytes.byteLength,
          lastOpened: old?.lastOpened ?? Date.now(),
          name: file.name ?? old?.name,
          parentId: file.parentId ?? old?.parentId,
          pageSizes: file.pageSizes ?? (keepPages || old?.modifiedTime === modifiedTime ? old?.pageSizes : undefined),
        };
        await Promise.all([
          tx.objectStore('fileMeta').put(meta),
          tx.objectStore('files').put({ fileId, modifiedTime, bytes }),
          also(tx),
        ]);
        return true;
      };
      return (await Promise.all([work(), tx.done]))[0];
    });
  }

  /** Um PDF que nasce no aparelho: os bytes e o pedido para criá-lo no Drive, juntos ou nenhum. */
  async putNew(file: NewCachedFile, pending: PendingSave): Promise<void> {
    await this.writeFile(file, false, ['files', 'fileMeta', 'pending'], (tx) => tx.objectStore('pending').put(pending));
    this.emit('pending');
    this.emit('files');
  }

  /** Atualiza só os dados do PDF guardado (nunca regrava os bytes). */
  async patchFileMeta(fileId: string, patch: Partial<Omit<FileMeta, 'fileId'>>): Promise<void> {
    await this.run(async (db) => {
      const tx = db.transaction('fileMeta', 'readwrite');
      const old = (await tx.store.get(fileId)) as FileMeta | undefined;
      await Promise.all([old && tx.store.put({ ...old, ...patch }), tx.done]);
    });
  }

  async deleteCached(fileIds: string[]): Promise<void> {
    if (!fileIds.length) return;
    await this.run(async (db) => {
      const tx = db.transaction(['files', 'fileMeta', 'kv'], 'readwrite');
      await Promise.all([
        ...fileIds.flatMap((id) => [tx.objectStore('files').delete(id), tx.objectStore('fileMeta').delete(id), tx.objectStore('kv').delete(readKey(id))]),
        tx.done,
      ]);
    });
    this.emit('files');
  }

  // ----- Mudanças ainda não enviadas -----

  async getPending(fileId: string): Promise<PendingSave | undefined> {
    return migratePending(await this.run((db) => db.get('pending', fileId) as Promise<PendingSave | OldPending | undefined>));
  }

  /**
   * Lê e regrava o pendente numa transação só, para duas gravações ao mesmo tempo não
   * se atropelarem. fn devolve o novo (undefined apaga; o mesmo objeto não muda nada).
   */
  async updatePending(fileId: string, fn: (current: PendingSave | undefined) => PendingSave | undefined): Promise<PendingSave | undefined> {
    const after = await this.run(async (db) => {
      const tx = db.transaction('pending', 'readwrite');
      const work = async () => {
        const before = migratePending((await tx.store.get(fileId)) as PendingSave | OldPending | undefined);
        const next = fn(before);
        if (next === before) return next;
        if (next) await tx.store.put(next);
        else await tx.store.delete(fileId);
        return next;
      };
      const [result] = await Promise.all([work(), tx.done]);
      return result;
    });
    this.emit('pending');
    return after;
  }

  /**
   * Conclui um envio: numa transação só, guarda a versão nova do PDF e atualiza o
   * pendente. Se não houver espaço para o PDF, o pendente é atualizado mesmo assim.
   */
  async finishUpload(file: NewCachedFile, fn: (current: PendingSave | undefined) => PendingSave | undefined): Promise<void> {
    try {
      await this.writeFile(file, true, ['files', 'fileMeta', 'pending'], async (tx) => {
        const store = tx.objectStore('pending');
        const before = migratePending((await store.get(file.fileId)) as PendingSave | OldPending | undefined);
        const next = fn(before);
        if (next === before) return;
        await (next ? store.put(next) : store.delete(file.fileId));
      });
      this.emit('pending');
      this.emit('files');
    } catch (err) {
      console.warn('PDF enviado, mas não guardado no aparelho', err);
      await this.updatePending(file.fileId, fn);
    }
  }

  /** Passa o pendente para outro arquivo (cópia de conflito), numa transação só. */
  async movePending(fromId: string, fn: (current: PendingSave) => PendingSave | undefined): Promise<void> {
    await this.run(async (db) => {
      const tx = db.transaction('pending', 'readwrite');
      const work = async () => {
        const before = migratePending((await tx.store.get(fromId)) as PendingSave | OldPending | undefined);
        if (!before) return;
        const next = fn(before);
        await Promise.all([tx.store.delete(fromId), next && tx.store.put(next)]);
      };
      await Promise.all([work(), tx.done]);
    });
    this.emit('pending');
  }

  async listPending(): Promise<PendingSave[]> {
    return ((await this.run((db) => db.getAll('pending'))) as (PendingSave | OldPending)[]).map((p) => migratePending(p)!);
  }

  /** Só os ids (não carrega os traços). */
  pendingIds(): Promise<string[]> {
    return this.run((db) => db.getAllKeys('pending') as Promise<string[]>);
  }

  // ----- Estrutura das pastas, para funcionar sem internet -----

  getList<T>(folderId: string): Promise<T[] | undefined> {
    return this.run((db) => db.get('lists', folderId) as Promise<T[] | undefined>);
  }

  /** Guarda o conteúdo de uma pasta e de quem cada item é filho. */
  async putList(folderId: string, entries: { id: string }[]): Promise<void> {
    await this.run(async (db) => {
      const tx = db.transaction(['lists', 'parents'], 'readwrite');
      await Promise.all([
        tx.objectStore('lists').put(entries, folderId),
        ...entries.map((e) => tx.objectStore('parents').put([folderId], e.id)),
        tx.done,
      ]);
    });
  }

  getParents(id: string): Promise<string[] | undefined> {
    return this.run((db) => db.get('parents', id) as Promise<string[] | undefined>);
  }

  async putParents(id: string, parents: string[]): Promise<void> {
    await this.run((db) => db.put('parents', parents, id));
  }

  async getAllParents(): Promise<Map<string, string[]>> {
    return this.run(async (db) => {
      const tx = db.transaction('parents');
      const [keys, values] = await Promise.all([tx.store.getAllKeys() as Promise<string[]>, tx.store.getAll() as Promise<string[][]>]);
      return new Map(keys.map((k, i) => [k, values[i]]));
    });
  }

  getThumb(fileId: string): Promise<Thumb | undefined> {
    return this.run((db) => db.get('thumbs', fileId) as Promise<Thumb | undefined>);
  }

  async putThumb(thumb: Thumb): Promise<void> {
    await this.run((db) => db.put('thumbs', thumb));
  }

  // ----- Biblioteca: recentes e favoritos -----

  async getRecents(): Promise<FileRef[]> {
    return ((await this.run((db) => db.get('kv', 'recents'))) as FileRef[] | undefined) ?? [];
  }

  async touchRecent(file: FileRef): Promise<void> {
    const list = (await this.getRecents()).filter((f) => f.id !== file.id);
    list.unshift({ ...file, openedAt: Date.now() });
    await this.run((db) => db.put('kv', list.slice(0, 30), 'recents'));
  }

  async removeRecents(ids: ReadonlySet<string>): Promise<void> {
    if (!ids.size) return;
    const left = (await this.getRecents()).filter((f) => !ids.has(f.id));
    await this.run((db) => db.put('kv', left, 'recents'));
  }

  async getFavorites(): Promise<FileRef[]> {
    return ((await this.run((db) => db.get('kv', 'favorites'))) as FileRef[] | undefined) ?? [];
  }

  async toggleFavorite(file: FileRef): Promise<boolean> {
    const list = await this.getFavorites();
    const exists = list.some((f) => f.id === file.id);
    const next = exists ? list.filter((f) => f.id !== file.id) : [file, ...list];
    await this.run((db) => db.put('kv', next, 'favorites'));
    return !exists;
  }

  /** Uma pasta ou PDF mudou de nome: troca em tudo o que está guardado, de uma vez só. */
  async renameEverywhere(id: string, name: string): Promise<void> {
    const swap = <T extends { id: string }>(list: T[] | undefined) => list?.map((e) => (e.id === id ? { ...e, name } : e));
    await this.run(async (db) => {
      const tx = db.transaction(['kv', 'lists', 'parents', 'fileMeta', 'pending'], 'readwrite');
      const kv = tx.objectStore('kv');
      const lists = tx.objectStore('lists');
      const work = async () => {
        const roots = swap((await kv.get('roots')) as RootFolder[] | undefined);
        if (roots) await kv.put(roots, 'roots');
        for (const key of ['recents', 'favorites']) {
          const list = swap((await kv.get(key)) as FileRef[] | undefined);
          // O caminho começa na pasta escolhida.
          if (list) await kv.put(list.map((f) => (f.rootId === id && f.path?.length ? { ...f, path: [name, ...f.path.slice(1)] } : f)), key);
        }
        for (const parent of ((await tx.objectStore('parents').get(id)) as string[] | undefined) ?? []) {
          const list = swap((await lists.get(parent)) as { id: string }[] | undefined);
          if (list) await lists.put(list, parent);
        }
        for (const store of ['fileMeta', 'pending'] as const) {
          const old = (await tx.objectStore(store).get(id)) as object | undefined;
          if (old) await tx.objectStore(store).put({ ...old, name });
        }
      };
      await Promise.all([work(), tx.done]);
    });
  }

  async getAllViews(): Promise<Record<string, ViewState>> {
    const keys = (await this.run((db) => db.getAllKeys('view'))) as string[];
    const values = (await this.run((db) => db.getAll('view'))) as ViewState[];
    return { ...Object.fromEntries(keys.map((k, i) => [k, values[i]])), ...Object.fromEntries(this.views) };
  }
}

/** Formatos antigos: o conjunto inteiro (entrega 2) ou só traços novos (etapa 1). */
type OldPending = Omit<PendingSave, 'upserts' | 'deletes'> & {
  annotations?: Annotation[];
  strokes?: { id: string; page: number; color: string; width: number; points: { x: number; y: number; pressure: number }[]; createdAt: number }[];
};

function migratePending(p: PendingSave | OldPending | undefined): PendingSave | undefined {
  if (!p) return undefined;
  if ('upserts' in p) return p as PendingSave;
  const { strokes, annotations, ...rest } = p;
  return {
    ...rest,
    upserts: annotations ?? (strokes ?? []).map((s) => ({ ...s, kind: 'ink', tool: 'pen' }) as Annotation),
    deletes: [],
    revision: rest.revision ?? 1,
  };
}
