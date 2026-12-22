/**
 * PDFs guardados no aparelho. Todo PDF aberto fica guardado; os marcados (e os das
 * pastas marcadas, com as subpastas) são baixados antes, um por vez, e atualizados.
 * Quando o espaço acaba, saem os menos usados que não estão marcados nem têm envio pendente.
 */
import { OFFLINE_LIMIT_BYTES } from '../config';
import type { LibraryRepository } from '../repo/libraryRepository';
import type { FileMeta, LocalStore } from '../storage/localStore';
import type { OfflineFileState, OfflineLibrary, OfflineSnapshot } from './contracts';
import { errorKind } from './errors';

type Item = { id: string; name: string };
type Pins = { files: Item[]; folders: Item[] };
type Wanted = { id: string; name: string; parentId: string; modifiedTime: string; size: number };

/** De quanto em quanto tempo procura novidades nas pastas marcadas. */
const SCAN_EVERY_MS = 5 * 60_000;

export class NoSpaceError extends Error {
  constructor() {
    super('Não há espaço neste aparelho para todos os PDFs marcados. Desmarque alguns ou libere espaço no iPad.');
    this.name = 'NoSpaceError';
  }
}

export class OfflineManager implements OfflineLibrary {
  private listeners = new Set<() => void>();
  private pins: Pins = { files: [], folders: [] };
  private queue = new Map<string, OfflineFileState>();
  private snapshot: OfflineSnapshot = { files: {}, pinnedFiles: new Set(), pinnedFolders: new Set(), bytes: 0 };
  private lastScanAt = 0;
  private refreshing: Promise<void> | null = null;
  /** Ligados pelo sincronizador: pedir trabalho, qual PDF está aberto e esperar a vez. */
  wake: () => void = () => undefined;
  openFileId: () => string | null = () => null;
  waitTurn: () => Promise<void> = async () => undefined;

  private constructor(
    private store: LocalStore,
    private repo: LibraryRepository,
    private limit: number,
  ) {
    store.onChange((topic) => {
      if (topic === 'files') void this.trim().then(() => this.publish());
    });
    store.makeRoom = () => this.makeRoom();
  }

  static async create(store: LocalStore, repo: LibraryRepository, limit = OFFLINE_LIMIT_BYTES): Promise<OfflineManager> {
    const manager = new OfflineManager(store, repo, limit);
    manager.pins = await store.getSetting<Pins>('offlinePins', manager.pins);
    await manager.publish();
    return manager;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getSnapshot = () => this.snapshot;

  private async publish() {
    const metas = await this.store.listFileMeta();
    const files: Record<string, OfflineFileState> = {};
    for (const f of this.pins.files) files[f.id] = 'queued';
    for (const [id, state] of this.queue) files[id] = state;
    let bytes = 0;
    for (const m of metas) {
      files[m.fileId] = 'ready'; // também enquanto uma versão nova é baixada
      bytes += m.size;
    }
    this.snapshot = {
      files,
      bytes,
      pinnedFiles: new Set(this.pins.files.map((f) => f.id)),
      pinnedFolders: new Set(this.pins.folders.map((f) => f.id)),
    };
    this.listeners.forEach((fn) => fn());
  }

  // ----- Marcar e desmarcar -----

  pinFile(file: Item) {
    return this.setPins({ ...this.pins, files: [...this.pins.files.filter((f) => f.id !== file.id), { id: file.id, name: file.name }] });
  }

  unpinFile(id: string) {
    return this.setPins({ ...this.pins, files: this.pins.files.filter((f) => f.id !== id) });
  }

  pinFolder(folder: Item) {
    return this.setPins({
      ...this.pins,
      folders: [...this.pins.folders.filter((f) => f.id !== folder.id), { id: folder.id, name: folder.name }],
    });
  }

  unpinFolder(id: string) {
    return this.setPins({ ...this.pins, folders: this.pins.folders.filter((f) => f.id !== id) });
  }

  private async setPins(pins: Pins) {
    this.pins = pins;
    this.lastScanAt = 0;
    await this.store.setSetting('offlinePins', pins);
    await this.publish();
    this.wake();
  }

  // ----- Baixar -----

  /** Baixa o que falta dos marcados. force ignora o intervalo entre as buscas por novidades. */
  refresh(force = false): Promise<void> {
    this.refreshing ??= this.doRefresh(force).finally(() => {
      this.refreshing = null;
      this.queue.clear();
      void this.publish();
    });
    return this.refreshing;
  }

  private async doRefresh(force: boolean) {
    if (!this.pins.files.length && !this.pins.folders.length) return;
    if (!force && Date.now() - this.lastScanAt < SCAN_EVERY_MS) return;
    const pinsAtStart = this.pins;
    const wanted = await this.collect();
    const metas = new Map((await this.store.listFileMeta()).map((m) => [m.fileId, m]));
    const missing = [...wanted.values()].filter((w) => metas.get(w.id)?.modifiedTime !== w.modifiedTime);
    this.queue = new Map(missing.map((w) => [w.id, 'queued']));
    await this.publish();

    let complete = true;
    for (const w of missing) {
      await this.waitTurn();
      if (this.pins !== pinsAtStart) break; // marcou ou desmarcou algo: recomeça com a lista nova
      // O PDF aberto cuida da própria versão; com envio pendente, a base precisa continuar guardada.
      if (w.id === this.openFileId() || (await this.store.getPending(w.id))) continue;
      this.queue.set(w.id, 'downloading');
      await this.publish();
      try {
        complete = (await this.download(w)) && complete;
      } catch (err) {
        if (errorKind(err) !== 'permanent') throw err; // sem acesso só a este arquivo: segue para o próximo
      }
      this.queue.delete(w.id);
    }
    if (this.pins !== pinsAtStart) this.wake();
    else if (complete) this.lastScanAt = Date.now();
  }

  /** false = o PDF foi aberto ou enviado durante o download: fica a cópia de lá. */
  private async download(w: Wanted): Promise<boolean> {
    await this.trim(w.size);
    const used = (await this.store.listFileMeta()).reduce((sum, m) => sum + (m.fileId === w.id ? 0 : m.size), 0);
    if (used + w.size > (await this.budget())) throw new NoSpaceError();
    const meta = { id: w.id, name: w.name, mimeType: 'application/pdf', parents: [w.parentId], modifiedTime: w.modifiedTime };
    const before = (await this.store.getFileMeta(w.id))?.modifiedTime;
    const pdf = await this.repo.download(meta);
    if (w.id === this.openFileId()) return false;
    const result = await this.repo.keep(pdf, before, true);
    if (result === 'full') throw new NoSpaceError();
    return result === 'kept';
  }

  /** Todos os PDFs marcados, com a versão atual do Drive. */
  private async collect(): Promise<Map<string, Wanted>> {
    const wanted = new Map<string, Wanted>();
    const seen = new Set<string>();
    const folders = this.pins.folders.map((f) => f.id);
    for (let id = folders.pop(); id; id = folders.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      try {
        for (const e of await this.repo.list(id)) {
          if (e.kind === 'folder') folders.push(e.id);
          else wanted.set(e.id, { ...e, size: e.size ?? 0 });
        }
      } catch (err) {
        if (errorKind(err) !== 'permanent') throw err; // pasta apagada ou sem acesso: ignora
      }
    }
    for (const { id } of this.pins.files) {
      if (wanted.has(id)) continue;
      try {
        const m = await this.repo.peek(id);
        wanted.set(id, { id, name: m.name, parentId: m.parents?.[0] ?? '', modifiedTime: m.modifiedTime, size: Number(m.size ?? 0) });
      } catch (err) {
        if (errorKind(err) !== 'permanent') throw err;
      }
    }
    return wanted;
  }

  // ----- Espaço -----

  private async budget(): Promise<number> {
    const quota = (await globalThis.navigator?.storage?.estimate?.().catch(() => undefined))?.quota;
    return Math.min(this.limit, quota ? quota * 0.6 : Infinity);
  }

  /** Cópias que podem sair do aparelho, da menos usada à mais usada. */
  private async removable(): Promise<FileMeta[]> {
    const [metas, pending, parents] = await Promise.all([this.store.listFileMeta(), this.store.pendingIds(), this.store.getAllParents()]);
    const keep = new Set([...pending, ...this.pins.files.map((f) => f.id), this.openFileId()]);
    const folders = new Set(this.pins.folders.map((f) => f.id));
    const inPinnedFolder = (id: string, depth = 0): boolean =>
      depth < 40 && (parents.get(id) ?? []).some((p) => folders.has(p) || inPinnedFolder(p, depth + 1));
    return metas.filter((m) => !keep.has(m.fileId) && !inPinnedFolder(m.fileId)).sort((a, b) => a.lastOpened - b.lastOpened);
  }

  /** Descarta os menos usados até caber no limite (deixando livre também "extra"). */
  private async trim(extra = 0): Promise<void> {
    const total = (await this.store.listFileMeta()).reduce((sum, m) => sum + m.size, 0);
    let excess = total + extra - (await this.budget());
    if (excess <= 0) return;
    const out: string[] = [];
    for (const m of await this.removable()) {
      if (excess <= 0) break;
      out.push(m.fileId);
      excess -= m.size;
    }
    await this.store.deleteCached(out);
  }

  /** O aparelho encheu: libera pelo menos 100 MB, se houver o que descartar. */
  private async makeRoom(): Promise<boolean> {
    let freed = 0;
    const out: string[] = [];
    for (const m of await this.removable()) {
      if (freed >= 100 * 1024 ** 2) break;
      out.push(m.fileId);
      freed += m.size;
    }
    await this.store.deleteCached(out);
    return out.length > 0;
  }

  async clearUnpinned(): Promise<void> {
    await this.store.deleteCached((await this.removable()).map((m) => m.fileId));
  }
}
