/**
 * O único sincronizador do app. Junta todos os motivos para sincronizar (voltou a
 * internet, voltou ao app, entrou no Google, um envio falhou) num trabalho só, sempre
 * na mesma ordem: PDF aberto, envios pendentes, PDFs marcados para uso sem internet.
 */
import type { LocalStore } from '../storage/localStore';
import type { SyncState, SyncStatus } from './contracts';
import type { OpenSession, SessionHost } from './documentSession';
import { errorKind, friendlyMessage } from './errors';
import { SCAN_EVERY_MS, type OfflineManager } from './offlineManager';
import type { FlushResult, SaveService } from './saveService';

const BACKOFF_START_MS = 5000;
const BACKOFF_MAX_MS = 5 * 60_000;
/** Com um PDF aberto, de quanto em quanto tempo pergunta se ele mudou no Drive. */
const WATCH_OPEN_MS = 60_000;

/** Espera antes da próxima tentativa: dobra a cada falha, com uma variação ao acaso. */
export function backoffDelay(failures: number, random = Math.random()): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_START_MS * 2 ** (failures - 1)) * (0.5 + random);
}

type Deps = {
  store: LocalStore;
  saver: SaveService;
  offline: OfflineManager;
  /** Há acesso válido ao Google agora. */
  isConnected: () => boolean;
  /** Sai para a tela do Google. Devolve um aviso se não der. */
  login: () => Promise<string | null>;
  isOnline?: () => boolean;
};

export class SyncManager implements SyncStatus, SessionHost {
  private state: SyncState;
  private listeners = new Set<() => void>();
  private session: OpenSession | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private working = 0;
  /** A internet voltou e o envio começa já: a rodinha gira em vez de mostrar a falha antiga. */
  private waking = false;
  private failures = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** PDFs com erro que só o usuário resolve: ficam de fora até ele pedir ou reabrir o app. */
  private blocked = new Set<string>();

  constructor(private d: Deps) {
    this.state = { online: this.online(), connected: d.isConnected(), busy: false, pendingCount: 0, lastSyncAt: null, problem: null };
    d.saver.watch({
      sending: () => this.set({ busy: true }),
      done: (id, res) => this.note(id, res),
    });
    d.store.onChange((topic) => topic === 'pending' && void this.count());
    d.offline.wake = () => this.kick(300);
    d.offline.openFileId = () => this.session?.fileId() ?? null;
    d.offline.waitTurn = () => this.quiet();
  }

  private online = () => (this.d.isOnline ? this.d.isOnline() : navigator.onLine !== false);

  // ----- Estado -----

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getState = () => this.state;

  private set(patch: Partial<SyncState>) {
    if ((Object.keys(patch) as (keyof SyncState)[]).every((k) => this.state[k] === patch[k])) return;
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  /** Relê internet, acesso ao Google e se há trabalho em andamento. */
  update() {
    this.set({ online: this.online(), connected: this.d.isConnected(), busy: this.waking || this.working > 0 || this.d.saver.active });
  }

  private async count() {
    try {
      this.set({ pendingCount: (await this.d.store.pendingIds()).length });
    } catch {
      /* só a contagem; tenta na próxima mudança */
    }
  }

  // ----- Quando sincronizar -----

  /** Liga os avisos do sistema e faz a primeira sincronização. */
  async start(): Promise<void> {
    window.addEventListener('online', () => this.wakeUp());
    window.addEventListener('offline', () => this.update());
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && this.wakeUp());
    window.addEventListener('focus', () => this.wakeUp());
    // O acesso vence com o app aberto: o estado precisa acompanhar.
    setInterval(() => this.update(), 30_000);
    setInterval(() => void this.checkOpenPdf(), WATCH_OPEN_MS);
    // Novidades nas pastas guardadas, mesmo com o app aberto e parado.
    setInterval(() => document.visibilityState === 'visible' && this.state.online && this.state.connected && this.kick(0), SCAN_EVERY_MS);
    this.set({ lastSyncAt: await this.d.store.getSetting<number | null>('lastSyncAt', null) });
    await this.count();
    this.kick(0);
  }

  /** Pergunta ao Drive (só os dados, sem baixar) se o PDF aberto mudou em outro aparelho. */
  async checkOpenPdf(): Promise<void> {
    this.update();
    if (!this.session || this.running || !this.state.online || !this.state.connected) return;
    if (globalThis.document?.visibilityState === 'hidden') return;
    await this.session.refresh();
    this.update();
  }

  /** Voltou a internet ou o app: tenta logo. focus e visibilitychange chegam juntos e viram um só. */
  private wakeUp() {
    this.waking = this.state.pendingCount > 0 && this.online() && this.d.isConnected();
    this.update();
    this.failures = 0;
    this.kick(200);
  }

  private kick(delay: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(false), delay);
  }

  attach(session: OpenSession): () => void {
    this.session = session;
    return () => {
      if (this.session !== session) return;
      this.session = null;
      if (this.d.offline.postponed) this.kick(1500);
    };
  }

  /** Espera o PDF aberto terminar de abrir e o usuário parar de escrever. */
  private async quiet() {
    for (let s = this.session; s; s = this.session) {
      await s.ready;
      if (s !== this.session) continue;
      if (s.isQuiet()) return;
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  // ----- Trabalho -----

  async syncNow(): Promise<void> {
    this.update();
    if (this.running) await this.running;
    await this.run(true);
  }

  private run(force: boolean): Promise<void> {
    this.waking = false;
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.work(force).finally(() => {
      this.running = null;
      if (this.again) this.kick(300);
      this.again = false;
    });
    return this.running;
  }

  private async work(force: boolean): Promise<void> {
    clearTimeout(this.timer);
    this.update();
    if (!this.state.connected || (!this.state.online && !force)) return;
    if (force) this.blocked.clear();
    const failuresBefore = this.failures;
    this.working++;
    this.update();
    try {
      const problemsBefore = this.blocked.size;
      await this.session?.sync();
      const open = this.session?.fileId();
      const results = await this.d.saver.flushAll((id) => id === open || this.blocked.has(id) || !this.d.isConnected());
      if (results.some((r) => r.kind === 'error' && errorKind(r.error) !== 'permanent')) return;
      await this.d.offline.refresh(force);
      if (this.failures !== failuresBefore) return; // o PDF aberto falhou: a nova tentativa já está marcada
      this.failures = 0;
      const now = Date.now();
      this.set({ lastSyncAt: now, ...(this.blocked.size === 0 && problemsBefore === 0 ? { problem: null } : {}) });
      void this.d.store.setSetting('lastSyncAt', now).catch(() => undefined);
    } catch (err) {
      this.failed(err);
    } finally {
      // A contagem primeiro: a rodinha só para de girar já sabendo se sobrou algo.
      await this.count();
      this.working--;
      this.update();
    }
  }

  /** Resultado de qualquer envio, venha do leitor ou daqui. */
  private note(fileId: string, res: FlushResult) {
    if (res.kind === 'error') this.failed(res.error, fileId);
    else {
      this.blocked.delete(fileId);
      if (res.kind !== 'nothing') this.failures = 0;
      if (res.kind === 'saved') this.set({ lastSyncAt: Date.now(), ...(this.blocked.size ? {} : { problem: null }) });
    }
    this.update();
  }

  private failed(err: unknown, fileId?: string) {
    const kind = errorKind(err);
    this.update();
    if (kind === 'auth') return; // connected=false já diz tudo
    if (kind === 'permanent' || (err as Error).name === 'NoSpaceError') {
      if (fileId) this.blocked.add(fileId);
      this.set({ problem: friendlyMessage(err) });
      return;
    }
    this.failures++;
    if (kind === 'retry' && this.failures >= 3) this.set({ problem: friendlyMessage(err) });
    this.kick(backoffDelay(this.failures));
  }

  async connect(): Promise<void> {
    await this.session?.saveLocal();
    const problem = await this.d.login();
    if (problem) this.set({ problem });
    // Quando o acesso volta sem sair da página, envia já o que ficou esperando.
    else if (this.d.isConnected()) await this.syncNow();
  }
}
