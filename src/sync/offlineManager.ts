/**
 * PDFs guardados no aparelho. Todo PDF aberto fica guardado; os marcados (e os das
 * pastas marcadas, com as subpastas) são baixados antes, um por vez, e atualizados.
 * Os marcados podem usar o espaço que o aparelho der; os outros têm um limite, e nele
 * saem os menos usados que não têm envio pendente.
 */
import { OFFLINE_LIMIT_BYTES } from '../config';
import type { LibraryRepository } from '../repo/libraryRepository';
import type { FileMeta, LocalStore } from '../storage/localStore';
import type { FolderProgress, OfflineFileState, OfflineLibrary, OfflineSnapshot } from './contracts';
import { errorKind } from './errors';

type Item = { id: string; name: string };
type Pins = { files: Item[]; folders: Item[] };
type Wanted = { id: string; name: string; parentId: string; modifiedTime: string; size: number };
type Listed = { kind: 'folder' | 'pdf'; id: string; modifiedTime?: string };

/** De quanto em quanto tempo procura novidades nas pastas marcadas. */
export const SCAN_EVERY_MS = 5 * 60_000;
/** Baixar algo deste tamanho com um PDF aberto pode faltar memória no iPad: espera ele fechar. */
const HEAVY_BYTES = 60 * 1024 ** 2;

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
  private snapshot: OfflineSnapshot = { files: {}, folders: {}, pinnedFiles: new Set(), pinnedFolders: new Set(), bytes: 0 };
  /** Sobrou PDF pesado para baixar quando o que está aberto fechar. */
  postponed = false;
  private lastScanAt = 0;
  private turn = 0;
  /** Durante os downloads, a tela é avisada no máximo a cada tanto (ms). */
  publishEvery = 350;
  private publishedAt = 0;
  private publishTimer: ReturnType<typeof setTimeout> | undefined;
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
      if (topic === 'files') void this.trim().then(() => this.publishSoon());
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

  /** Junta os avisos que vêm um atrás do outro: cada um relê o banco e redesenha a biblioteca. */
  private publishSoon() {
    if (this.publishTimer) return;
    const wait = this.publishedAt + this.publishEvery - Date.now();
    if (wait <= 0) return void this.publish();
    this.publishTimer = setTimeout(() => {
      this.publishTimer = undefined;
      void this.publish();
    }, wait);
  }

  private async publish() {
    this.publishedAt = Date.now();
    const turn = ++this.turn;
    const metas = await this.store.listFileMeta();
    const files: Record<string, OfflineFileState> = {};
    for (const f of this.pins.files) files[f.id] = 'queued';
    for (const [id, state] of this.queue) files[id] = state;
    let bytes = 0;
    for (const m of metas) {
      files[m.fileId] = 'ready'; // também enquanto uma versão nova é baixada
      bytes += m.size;
    }
    const folders = await this.progress(new Map(metas.map((m) => [m.fileId, m])));
    // Outra leitura, mais nova, já está a caminho.
    if (turn !== this.turn) return;
    this.snapshot = {
      files,
      folders,
      bytes,
      pinnedFiles: new Set(this.pins.files.map((f) => f.id)),
      pinnedFolders: new Set(this.pins.folders.map((f) => f.id)),
    };
    this.listeners.forEach((fn) => fn());
  }

  /** Quanto de cada pasta marcada, e das que estão dentro dela, já está no aparelho. */
  private async progress(metas: Map<string, FileMeta>): Promise<Record<string, FolderProgress>> {
    const out: Record<string, FolderProgress> = {};
    const measure = async (id: string, above: ReadonlySet<string>): Promise<FolderProgress> => {
      if (out[id]) return out[id];
      const sum: FolderProgress = { total: 0, ready: 0, bytes: 0, known: true };
      const list = await this.store.getList<Listed>(id).catch(() => undefined);
      if (!list) sum.known = false;
      const inside = new Set([...above, id]);
      for (const e of list ?? []) {
        if (e.kind === 'folder') {
          if (inside.has(e.id)) continue;
          const sub = await measure(e.id, inside);
          sum.total += sub.total;
          sum.ready += sub.ready;
          sum.bytes += sub.bytes;
          sum.known &&= sub.known;
        } else {
          const meta = metas.get(e.id);
          sum.total++;
          if (meta) {
            sum.ready++;
            sum.bytes += meta.size;
          }
        }
      }
      return (out[id] = sum);
    };
    for (const f of this.pins.folders) await measure(f.id, new Set());
    return out;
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
    const kept = this.store.setSetting('offlinePins', pins);
    await this.publish(); // a marca aparece sem esperar a gravação
    await kept;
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
    // Os menores primeiro: logo há o que ler.
    const missing = [...wanted.values()].filter((w) => metas.get(w.id)?.modifiedTime !== w.modifiedTime).sort((a, b) => a.size - b.size);
    this.postponed = false;
    this.queue = new Map(missing.map((w) => [w.id, 'queued']));
    if (missing.length) await this.publish();

    let complete = true;
    for (const w of missing) {
      await this.waitTurn();
      if (this.pins !== pinsAtStart) break; // marcou ou desmarcou algo: recomeça com a lista nova
      // O PDF aberto cuida da própria versão; com envio pendente, a base precisa continuar guardada.
      if (w.id === this.openFileId() || (await this.store.getPending(w.id))) continue;
      if (w.size > HEAVY_BYTES && this.openFileId()) {
        this.postponed = true;
        complete = false;
        continue;
      }
      this.queue.set(w.id, 'downloading');
      this.publishSoon();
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
    if (used + w.size > (await this.room())) throw new NoSpaceError();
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

  /** O que o aparelho dá ao app, com folga. */
  private async room(): Promise<number> {
    const quota = (await globalThis.navigator?.storage?.estimate?.().catch(() => undefined))?.quota;
    return quota ? quota * 0.6 : Infinity;
  }

  /** Cópias que podem sair do aparelho, da menos usada à mais usada, e quanto ocupam as marcadas. */
  private async sortOut(): Promise<{ removable: FileMeta[]; total: number; pinned: number }> {
    const [metas, pending, parents] = await Promise.all([this.store.listFileMeta(), this.store.pendingIds(), this.store.getAllParents()]);
    const files = new Set(this.pins.files.map((f) => f.id));
    const busy = new Set([...pending, this.openFileId()]);
    const folders = new Set(this.pins.folders.map((f) => f.id));
    const inPinnedFolder = (id: string, depth = 0): boolean =>
      depth < 40 && (parents.get(id) ?? []).some((p) => folders.has(p) || inPinnedFolder(p, depth + 1));
    const isPinned = (m: FileMeta) => files.has(m.fileId) || inPinnedFolder(m.fileId);
    const sum = (list: FileMeta[]) => list.reduce((n, m) => n + m.size, 0);
    return {
      removable: metas.filter((m) => !busy.has(m.fileId) && !isPinned(m)).sort((a, b) => a.lastOpened - b.lastOpened),
      total: sum(metas),
      pinned: sum(metas.filter(isPinned)),
    };
  }

  /** Descarta os menos usados até caber no limite (deixando livre também "extra"). */
  private async trim(extra = 0): Promise<void> {
    const { removable, total, pinned } = await this.sortOut();
    let excess = Math.max(total - pinned - this.limit, total + extra - (await this.room()));
    if (excess <= 0) return;
    const out: string[] = [];
    for (const m of removable) {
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
    for (const m of (await this.sortOut()).removable) {
      if (freed >= 100 * 1024 ** 2) break;
      out.push(m.fileId);
      freed += m.size;
    }
    await this.store.deleteCached(out);
    return out.length > 0;
  }

  async clearUnpinned(): Promise<void> {
    await this.store.deleteCached((await this.sortOut()).removable.map((m) => m.fileId));
  }
}
