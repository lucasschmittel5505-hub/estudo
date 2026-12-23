/**
 * Sessão de um PDF aberto: abre primeiro o que está no aparelho, grava cada mudança
 * logo em seguida, envia ao Drive e troca pela versão mais nova sem interromper.
 *
 * Não depende do React nem do pdf.js (vêm em "viewer"), para poder ser testada inteira.
 * Regra acima de todas: uma anotação feita está sempre no rascunho do aparelho ou
 * confirmada no Drive.
 */
import { DocumentStore, type Changes } from '../annotations/documentStore';
import type { ExtractedAnnotation } from '../annotations/pdfAnnotations';
import { AUTOSAVE_MS } from '../config';
import { nextRevision } from './revision';
import { PDF_MIME, type DriveFile } from '../drive/driveClient';
import type { LibraryRepository, OpenedPdf } from '../repo/libraryRepository';
import type { LocalStore, PendingSave } from '../storage/localStore';
import { activity } from '../viewer/activity';
import { errorKind, friendlyMessage, openMessage } from './errors';
import type { FlushResult, SaveService, SaveTarget } from './saveService';
import { uploadDelay, uploadIdle } from './uploadPace';

export type SaveStatus =
  | { kind: 'idle' }
  | { kind: 'local' }
  | { kind: 'sending' }
  | { kind: 'sent' }
  | { kind: 'conflict'; name: string }
  | { kind: 'error'; message: string; needsLogin: boolean };

export type PageSize = { width: number; height: number };
export type Loaded<Doc> = { doc: Doc; sizes: PageSize[]; ink: DocumentStore };

export type SessionState<Doc> = {
  loaded: Loaded<Doc> | null;
  loadError: string | null;
  status: SaveStatus;
  /** Sobe quando anotações do arquivo passam a ser desenhadas pelo app (e não pelo pdf.js). */
  hiddenVersion: number;
  /** Páginas com anotações nossas já no arquivo: só elas são redesenhadas quando ele acaba de ser lido. */
  hiddenPages: ReadonlySet<number>;
  /** Preenchido quando o PDF não aceita anotações: motivo, para mostrar ao usuário. */
  readOnly: string | null;
};

/** O que a sessão precisa do leitor de PDF. */
export type Viewer<Doc> = {
  /** Não pode consumir os bytes. */
  load(bytes: Uint8Array): Promise<Doc>;
  pageCount(doc: Doc): number;
  /** Tamanho de cada página; em PDFs longos, o das últimas pode ser só suposto. */
  pageSizes(doc: Doc): Promise<PageSize[]>;
  /** Confere os tamanhos supostos. null se já estavam certos. */
  completeSizes(doc: Doc, sizes: PageSize[]): Promise<PageSize[] | null>;
  /** Aplica mudanças e folhas novas numa cópia dos bytes. */
  apply(bytes: Uint8Array, changes: Changes, sheets: string[]): Promise<Uint8Array>;
  /** Pode consumir os bytes. */
  extract(bytes: Uint8Array): Promise<ExtractedAnnotation[]>;
  /** Esconde do desenho do PDF as anotações que o app desenha. */
  hide(doc: Doc, refs: string[]): void;
  destroy(doc: Doc): void;
};

/** O sincronizador, visto pela sessão: ele chama sync() ao voltar a internet, ao app etc. */
export type SessionHost = { attach(session: OpenSession): () => void };
export type OpenSession = {
  fileId(): string;
  /** Termina quando o PDF abriu por completo (ou falhou). */
  ready: Promise<void>;
  /** O usuário não está escrevendo agora. */
  isQuiet(): boolean;
  saveLocal(): Promise<void>;
  sync(): Promise<unknown>;
  /** Busca a versão mais nova do Drive, se houver (sem mudança, só pergunta). */
  refresh(): Promise<void>;
};

/** Sem mudanças por este tempo (e sem gesto), dá para trocar o PDF sem atrapalhar. */
const QUIET_MS = 2000;
/** Fora da tela por mais que isto, pergunta ao Drive na volta se há versão nova. */
const STALE_MS = 60_000;


/** PDF que pesa na memória do iPad: fora da tela, só fica aberto enquanto o app está em uso. */
export const HEAVY_BYTES = 60 * 1024 ** 2;

const NO_CHANGES: Changes = { upserts: [], deletes: [] };
const isEmpty = (c: Changes) => c.upserts.length === 0 && c.deletes.length === 0;
const refsOf = (found: ExtractedAnnotation[]) => found.map((f) => f.ref).filter((r): r is string => !!r);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class DocumentSession<Doc> implements OpenSession {
  private state: SessionState<Doc> = { loaded: null, loadError: null, status: { kind: 'idle' }, hiddenVersion: 0, hiddenPages: new Set(), readOnly: null };
  private listeners = new Set<() => void>();
  private target: SaveTarget | null = null;
  /** Versão do Drive que está aberta na tela. */
  private remoteVersion = '';
  /** O Drive já tem mudanças de outro lugar que ainda não aparecem na tela. */
  private behind = false;
  /** Revisão das anotações que já está gravada no aparelho. */
  private savedRevision = 0;
  /** Rascunhos que incluem o que esta sessão conhece (para interpretar os envios). */
  private knownDrafts = new Set<number>();
  private owned = new Set<string>();
  private draftTimer: ReturnType<typeof setTimeout> | undefined;
  private uploadTimer: ReturnType<typeof setTimeout> | undefined;
  /** Quanto a última gravação custou, para espaçar as próximas quando há muitos traços. */
  private saveCost = 0;
  private lastChangeAt = 0;
  /** Desde quando há anotação esperando para subir (0 = nada). */
  private waitingSince = 0;
  private fileBytes = 0;
  private uploading: Promise<FlushResult | null> | null = null;
  private refreshing: Promise<void> | null = null;
  /** Avisos de envio que chegaram antes de as anotações do arquivo serem already. */
  private early: (() => void)[] = [];
  private closed = false;
  /** Fora da tela, mas ainda aberta (ver sessionBank.ts). */
  private parked = false;
  /** Chegou algo novo do Drive enquanto estava fora da tela: busca ao voltar. */
  private missed = false;
  private parkedAt = 0;
  /** Versão que o aparelho guardava quando ela saiu da tela. */
  private keptAtPark: Promise<string | undefined> = Promise.resolve(undefined);
  private detach: (() => void) | undefined;
  private stops: (() => void)[] = [];
  ready: Promise<void>;

  constructor(
    private id: string,
    private d: {
      repo: LibraryRepository;
      store: LocalStore;
      saver: SaveService;
      viewer: Viewer<Doc>;
      host?: SessionHost;
      /** Chamado logo antes de trocar o PDF na tela (guarda a posição de leitura). */
      beforeSwap?: () => Promise<void>;
      quietMs?: number;
      uploadIdleMs?: number;
      heavyBytes?: number;
    },
  ) {
    this.stops.push(d.saver.watch({ sending: (id, sent) => this.onSending(id, sent), done: (id, res) => this.onSent(id, res) }));
    this.ready = this.open();
    this.detach = d.host?.attach(this);
  }

  getState = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  fileId = () => this.target?.fileId ?? this.id;
  /** Tamanho do PDF aberto. */
  get bytes() {
    return this.fileBytes;
  }
  /** Dá para voltar a ela no estado em que está (senão, o certo é abrir o PDF de novo). */
  get reusable() {
    return !this.closed && !this.state.loadError && !this.state.readOnly && (this.state.status.kind !== 'error' || this.state.status.needsLogin) && this.fileId() === this.id;
  }
  isQuiet = () => !activity.busy() && Date.now() - this.lastChangeAt >= (this.d.quietMs ?? QUIET_MS);

  private set(patch: Partial<SessionState<Doc>>) {
    if (this.closed) return;
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  private get ink() {
    return this.state.loaded?.ink ?? null;
  }

  // ----- Abrir -----

  private async open(): Promise<void> {
    const { repo, store, viewer } = this.d;
    try {
      let local = await repo.openLocal(this.id);
      if (!local) {
        // Lê o pendente antes de baixar: se um envio terminar no meio, nada fica de fora.
        const pending = await store.getPending(this.id);
        local = { pdf: await repo.open(this.id), pending };
      }
      // Já trocou de aba: não abre à toa um PDF que pode ter centenas de MB.
      if (this.closed) return;
      let { pdf } = local;
      let { pending } = local;
      let blocked: string | null = null;
      // Saiu da tela antes de abrir: um PDF enorme abre só quando voltarem a ele.
      if (this.parked && pdf.bytes.byteLength > (this.d.heavyBytes ?? HEAVY_BYTES)) return this.close();
      const size = (this.fileBytes = pdf.bytes.byteLength);
      const version = pdf.modifiedTime;
      const sheets = !!pending?.sheets?.length;
      // Já already numa abertura anterior desta mesma versão: aparecem junto com a página.
      const reading = sheets ? null : store.getRead(this.id, version, size).catch(() => null);
      // Folhas que ainda não chegaram ao Drive: a cópia guardada não as tem.
      if (pending?.sheets?.length) pdf = { ...pdf, bytes: await viewer.apply(pdf.bytes, NO_CHANGES, pending.sheets) };
      const doc = await viewer.load(pdf.bytes);
      const [sizes, read] = await Promise.all([this.sizesOf(doc, pdf), reading]);
      if (this.closed) return viewer.destroy(doc);
      // Antes do primeiro desenho: a página não precisa ser refeita depois.
      if (read) viewer.hide(doc, refsOf(read));

      if (pending?.pageCount !== undefined && pending.pageCount !== sizes.length) {
        // O arquivo mudou de páginas desde estas anotações: primeiro elas vão para a cópia de conflito.
        const res = await this.d.saver.flush(this.id);
        if (res.kind === 'conflict') this.set({ status: { kind: 'conflict', name: res.file.name } });
        if (res.kind !== 'error') {
          viewer.destroy(doc);
          return this.open();
        }
        // Ainda não foram: dá para ler, mas não para escrever por cima delas.
        blocked = `Este PDF mudou de páginas e há anotações suas esperando para ir ao Drive. ${friendlyMessage(res.error)}`;
        pending = undefined;
      }

      if (!blocked) {
        this.target = {
          fileId: this.id,
          name: pdf.name,
          parentId: pdf.parentId,
          baseModifiedTime: pending?.baseModifiedTime ?? pdf.modifiedTime,
          pageCount: sizes.length,
          sheets: pending?.sheets ?? [],
        };
      }
      this.remoteVersion = pdf.modifiedTime;
      if (pending) this.knownDrafts.add(pending.revision);
      const ink = new DocumentStore([], false);
      this.stops.push(ink.subscribe(() => this.onChange()));
      this.set({ loaded: { doc, sizes, ink }, ...(blocked ? { readOnly: blocked, status: { kind: 'error', message: blocked, needsLogin: false } } : {}) });
      void this.settleSizes(doc, sizes, pdf);
      if (pending?.create) this.scheduleUpload();
      if (read) return await this.takeAnnotations(ink, read, pending);
      const found = await this.readAnnotations(pdf.bytes);
      if (!found || this.closed) return;
      const taken = this.takeAnnotations(ink, found, pending);
      this.hideOwn(doc, found);
      if (!sheets) this.keepRead(version, size, found);
      await taken;
    } catch (err) {
      this.set({ loadError: openMessage(err) });
    }
  }

  private async sizesOf(doc: Doc, pdf: OpenedPdf): Promise<PageSize[]> {
    if (pdf.pageSizes?.length === this.d.viewer.pageCount(doc)) return pdf.pageSizes;
    return this.d.viewer.pageSizes(doc);
  }

  /** Com o PDF já na tela, confere os tamanhos supostos e os guarda para a próxima vez. */
  private async settleSizes(doc: Doc, sizes: PageSize[], pdf: OpenedPdf) {
    if (sizes === pdf.pageSizes) return;
    try {
      const right = (await this.d.viewer.completeSizes(doc, sizes)) ?? sizes;
      const { loaded } = this.state;
      if (right !== sizes && loaded?.doc === doc) this.set({ loaded: { ...loaded, sizes: right } });
      if ((await this.d.store.getFileMeta(pdf.id))?.modifiedTime === pdf.modifiedTime) await this.d.store.patchFileMeta(pdf.id, { pageSizes: right });
    } catch {
      /* fechou no meio: mede de novo na próxima abertura */
    }
  }

  /** Anotações do arquivo: already em segundo plano. Enquanto isso já dá para escrever. */
  private async readAnnotations(bytes: Uint8Array): Promise<ExtractedAnnotation[] | null> {
    try {
      return await this.d.viewer.extract(bytes);
    } catch (err) {
      // O que for escrito continua indo para o rascunho; só não dá para juntar com o arquivo.
      const permanent = errorKind(err) === 'permanent';
      const message = permanent ? friendlyMessage(err) : 'Não deu para ler as anotações deste PDF. Feche e abra de novo.';
      this.set({ readOnly: message, status: { kind: 'error', message, needsLogin: false } });
      return null;
    }
  }

  private async takeAnnotations(ink: DocumentStore, found: ExtractedAnnotation[], pending: PendingSave | undefined) {
    const changedBefore = ink.revision > 0;
    for (const a of [...(pending?.upserts ?? []), ...(pending?.deletes ?? [])]) this.owned.add(a.id);
    ink.loadFromFile(found.map((f) => f.annotation), pending, pending?.attempted);
    if (!changedBefore) this.savedRevision = ink.revision;
    this.early.splice(0).forEach((fn) => fn());
    if (changedBefore) await this.saveLocal();
  }

  /** Guarda o que foi lido, para a próxima abertura desta versão. */
  private keepRead(version: string, size: number, found: ExtractedAnnotation[]) {
    const id = this.fileId();
    activity.whenFree(() => void this.d.store.putRead(id, version, size, found).catch(() => undefined));
  }

  private hideOwn(doc: Doc, found: ExtractedAnnotation[]) {
    const own = found.filter((f) => f.ref);
    if (!own.length) return;
    this.d.viewer.hide(doc, refsOf(own));
    this.set({ hiddenPages: new Set(own.map((f) => f.annotation.page)) });
  }

  // ----- Gravar no aparelho -----

  private onChange() {
    if (this.closed || !this.ink || this.ink.revision === this.savedRevision) return;
    this.lastChangeAt = Date.now();
    this.scheduleSave();
    this.scheduleUpload();
  }

  private scheduleSave() {
    this.draftTimer ??= setTimeout(() => {
      this.draftTimer = undefined;
      void this.saveLocal();
    }, Math.max(AUTOSAVE_MS, this.saveCost * 20));
  }

  private scheduleUpload() {
    clearTimeout(this.uploadTimer);
    const now = Date.now();
    this.waitingSince ||= now;
    const wait = uploadDelay(this.d.uploadIdleMs ?? uploadIdle(this.fileBytes), this.waitingSince, now);
    // No meio de um traço, espera a caneta subir.
    this.uploadTimer = setTimeout(() => activity.whenFree(() => void this.upload()), wait);
  }

  /** Grava agora o que mudou. A gravação começa antes de qualquer espera (o app pode estar fechando). */
  async saveLocal(): Promise<void> {
    const ink = this.ink;
    if (!ink || !this.target || ink.revision === this.savedRevision) return;
    const start = performance.now();
    const before = this.savedRevision;
    this.savedRevision = ink.revision;
    const changes = ink.changes();
    const revision = nextRevision();
    this.knownDrafts.add(revision);
    const writing = this.d.saver.saveDraft(this.target, changes.upserts, changes.deletes, revision, this.owned);
    this.saveCost = performance.now() - start;
    try {
      await writing;
      if ((!isEmpty(changes) || this.target.sheets?.length) && this.state.status.kind !== 'sending' && this.state.status.kind !== 'local') this.set({ status: { kind: 'local' } });
    } catch (err) {
      console.error('Falha ao gravar no aparelho', err);
      if (this.savedRevision === ink.revision) this.savedRevision = before;
      this.set({ status: { kind: 'error', message: 'Não deu para gravar neste aparelho. Verifique o espaço livre no iPad.', needsLogin: false } });
      if (!this.closed) setTimeout(() => this.scheduleSave(), 3000);
    }
  }

  // ----- Enviar -----

  /** Salva no aparelho e envia ao Drive, até não sobrar nada. */
  upload(): Promise<FlushResult | null> {
    clearTimeout(this.uploadTimer);
    this.waitingSince = 0;
    this.uploading ??= this.doUpload().finally(() => (this.uploading = null));
    return this.uploading;
  }

  private async doUpload(): Promise<FlushResult | null> {
    let last: FlushResult | null = null;
    // O limite evita prender quem escreve sem parar; o resto vai no próximo envio.
    for (let i = 0; i < 5; i++) {
      if (!this.closed) await this.saveLocal();
      if (!this.target || !(await this.d.store.getPending(this.target.fileId))) break;
      if (this.state.status.kind !== 'sending') this.set({ status: { kind: 'sending' } });
      const res = await this.d.saver.flush(this.target.fileId);
      if (res.kind === 'nothing') break;
      last = res;
      if (res.kind === 'error') break;
    }
    if (this.state.status.kind === 'sending') this.set({ status: { kind: last ? 'sent' : 'idle' } });
    return last;
  }

  private onSending(fileId: string, sent: Changes) {
    if (!this.target && fileId === this.id) return void this.early.push(() => this.onSending(fileId, sent));
    if (fileId === this.target?.fileId) this.ink?.markSending(sent);
  }

  private onSent(fileId: string, res: FlushResult) {
    // O PDF ainda está abrindo: o aviso vale depois que as anotações forem already.
    if (!this.target && fileId === this.id) return void this.early.push(() => this.onSent(fileId, res));
    if (!this.target || fileId !== this.target.fileId) return;
    if (res.kind === 'error') {
      const kind = errorKind(res.error);
      // Sem internet não é erro: está salvo no aparelho e vai sozinho depois.
      if (kind === 'offline' || kind === 'retry') this.set({ status: { kind: 'local' } });
      else this.set({ status: { kind: 'error', message: friendlyMessage(res.error), needsLogin: kind === 'auth' } });
      return;
    }
    if (res.kind === 'nothing') return;
    // Rascunho de outra aba: a tela não tem o que foi enviado; a versão nova chega por refresh().
    if (!this.knownDrafts.has(res.sent.revision)) return void this.refresh();

    this.target = { ...this.target, fileId: res.file.id, name: res.file.name, baseModifiedTime: res.file.modifiedTime, sheets: this.target.sheets?.filter((id) => !res.sent.sheets?.includes(id)) };
    this.behind = res.kind === 'saved' && (res.merged || this.behind);
    if (!this.behind) this.remoteVersion = res.file.modifiedTime;
    const settle = () => {
      this.ink!.markSynced(res.sent);
      // A base mudou: regrava o que sobrou (ou limpa o rascunho).
      this.savedRevision = -1;
      if (!this.closed) void this.saveLocal();
    };
    if (this.ink?.complete) settle();
    else this.early.push(settle);
    if (res.kind === 'conflict') this.set({ status: { kind: 'conflict', name: res.file.name } });
    else {
      this.set({ status: { kind: 'sent' } });
      if (this.behind) void this.refresh();
    }
  }

  // ----- Versão mais nova -----

  /** Envia o que falta e busca a versão mais nova do Drive. */
  async sync(): Promise<void> {
    await this.ready;
    if (this.closed || !this.target) return;
    const res = await this.upload();
    if (res?.kind === 'error') return;
    await this.refresh();
  }

  /**
   * Se o Drive tem versão mais nova, prepara por trás e troca quando não atrapalhar.
   * known: a versão que já está guardada no aparelho, para não perguntar ao Drive.
   */
  refresh(known?: DriveFile): Promise<void> {
    this.refreshing ??= this.doRefresh(known)
      .catch((err: unknown) => {
        if (errorKind(err) === 'permanent') this.set({ status: { kind: 'error', message: friendlyMessage(err), needsLogin: false } });
      })
      .finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  private async doRefresh(known?: DriveFile) {
    // Fora da tela não prepara nada: a troca acontece quando ela voltar.
    if (this.parked) return void (this.missed = true);
    if (known) return void (await this.tryRefresh(known));
    // Se algo for enviado durante o preparo, o que foi preparado já é velho: recomeça.
    for (let i = 0; i < 5; i++) if (await this.tryRefresh()) return;
  }

  /** false = a versão preparada ficou velha no meio e foi descartada. */
  private async tryRefresh(known?: DriveFile): Promise<boolean> {
    const { repo, store, viewer, saver } = this.d;
    const ink = this.ink;
    if (!this.target || !ink?.complete) return true;
    const { fileId, baseModifiedTime: base } = this.target;
    // Nasceu aqui e ainda não existe no Drive: não há o que perguntar.
    if (!known && (await store.getPending(fileId))?.create) return true;
    const meta = known ?? (await repo.peek(fileId));
    if (this.closed || meta.modifiedTime === this.remoteVersion) return true;

    // Depois de um envio que juntou mudanças, a versão nova já está no aparelho.
    const cached = (await store.getFileMeta(fileId))?.modifiedTime;
    const saved = cached === meta.modifiedTime ? await store.getCachedFile(fileId) : undefined;
    const pdf: OpenedPdf = saved
      ? { id: fileId, name: meta.name, parentId: meta.parents?.[0] ?? '', modifiedTime: saved.modifiedTime, bytes: saved.bytes, fromCache: true }
      : await repo.download(meta);
    const doc = await viewer.load(pdf.bytes);
    let swapped = false;
    try {
      const supposed = await viewer.pageSizes(doc);
      const sizes = (await viewer.completeSizes(doc, supposed)) ?? supposed;
      const size = pdf.bytes.byteLength;
      const already = await store.getRead(fileId, pdf.modifiedTime, size).catch(() => null);
      const found = already ?? (await viewer.extract(saved ? pdf.bytes : pdf.bytes.slice()));
      if (!already) this.keepRead(pdf.modifiedTime, size, found);
      for (;;) {
        while (!this.closed && !this.isQuiet()) await sleep(Math.min(250, this.d.quietMs ?? 250));
        await this.saveLocal();
        await this.d.beforeSwap?.();
        if (this.closed || this.target.fileId !== fileId) return true; // fechou ou virou cópia de conflito
        if (this.target.baseModifiedTime !== base) return false;
        if (saver.isSending(fileId)) await sleep(50);
        else if (this.isQuiet() && ink.revision === this.savedRevision) break;
      }
      const old = this.state.loaded!;
      if (this.target.sheets?.length || (sizes.length !== old.sizes.length && !isEmpty(ink.changes()))) {
        // As anotações daqui cairiam na página errada (ou a folha nova sumiria da tela): o próximo envio resolve.
        this.scheduleUpload();
        return true;
      }
      // Daqui até o fim da troca não há espera: nenhum traço pode entrar no meio.
      swapped = true;
      viewer.hide(doc, refsOf(found));
      ink.rebase(found.map((f) => f.annotation));
      this.remoteVersion = pdf.modifiedTime;
      this.behind = false;
      this.target = { ...this.target, name: pdf.name, baseModifiedTime: pdf.modifiedTime, pageCount: sizes.length };
      const pendingLeft = !isEmpty(ink.changes());
      this.savedRevision = pendingLeft ? -1 : ink.revision;
      this.set({ loaded: { doc, sizes, ink }, hiddenVersion: this.state.hiddenVersion + 1 });
      if (!saved) await repo.keep({ ...pdf, pageSizes: sizes }, cached);
      else await store.patchFileMeta(fileId, { pageSizes: sizes });
      await this.saveLocal();
      // Só depois de a tela já estar mostrando o novo.
      setTimeout(() => viewer.destroy(old.doc), 1500);
      return true;
    } finally {
      if (!swapped) viewer.destroy(doc);
    }
  }

  // ----- Caderno e cópias -----

  /** A cópia guardada na versão em que as anotações se apoiam (baixa se não estiver no aparelho). */
  private async baseBytes(): Promise<Uint8Array> {
    const { store, repo } = this.d;
    const fileId = this.fileId();
    for (let i = 0; i < 20; i++) {
      const file = await store.getCachedFile(fileId);
      if (file && (!this.target || file.modifiedTime === this.target.baseModifiedTime)) return file.bytes;
      if (!file) break;
      // Um envio está terminando: a cópia guardada e a tela já vão se acertar.
      await sleep(50);
    }
    return (await repo.open(fileId)).bytes;
  }

  /**
   * Acrescenta uma folha igual no fim do caderno e a mostra na hora. Ela vai para o
   * rascunho do aparelho e sobe junto com as anotações, com ou sem internet agora.
   */
  async addSheet(id: string): Promise<void> {
    await this.ready;
    const { viewer } = this.d;
    if (!this.target || !this.ink?.complete) throw new Error('O caderno ainda está abrindo.');
    const base = await this.baseBytes();
    const bytes = await viewer.apply(base, NO_CHANGES, [...(this.target.sheets ?? []), id]);
    const doc = await viewer.load(bytes);
    let swapped = false;
    try {
      const sizes = await viewer.pageSizes(doc);
      const found = await viewer.extract(bytes);
      while (!this.closed && activity.busy()) await sleep(50);
      await this.d.beforeSwap?.();
      const old = this.state.loaded;
      if (this.closed) {
        // A aba fechou no meio: a folha foi pedida e não pode sumir.
        if (sizes.length === old!.sizes.length + 1) await this.d.saver.saveSheet(this.target, id, nextRevision());
        return;
      }
      if (!old) return;
      // O caderno mudou no Drive enquanto a folha era feita: tentar de novo já pega a versão certa.
      if (sizes.length !== old.sizes.length + 1) throw new Error('O caderno mudou agora mesmo.');
      swapped = true;
      viewer.hide(doc, refsOf(found));
      this.target = { ...this.target, pageCount: sizes.length, sheets: [...(this.target.sheets ?? []), id] };
      this.savedRevision = -1;
      this.set({ loaded: { ...old, doc, sizes }, hiddenVersion: this.state.hiddenVersion + 1 });
      setTimeout(() => viewer.destroy(old.doc), 1500);
      await this.saveLocal();
      this.scheduleUpload();
    } finally {
      if (!swapped) viewer.destroy(doc);
    }
  }

  /** O PDF como está na tela, com tudo o que ainda não foi enviado. */
  async copy(): Promise<Uint8Array> {
    await this.ready;
    const bytes = await this.baseBytes();
    // Protegido, ou com as anotações ilegíveis: vai como está.
    if (this.state.readOnly || !this.target || !this.ink) return bytes;
    const changes = this.ink.changes();
    const sheets = this.target.sheets ?? [];
    return isEmpty(changes) && !sheets.length ? bytes : this.d.viewer.apply(bytes, changes, sheets);
  }

  // ----- Fechar -----

  /** Sai da tela sem fechar: o que foi escrito é gravado e os envios continuam sendo acompanhados. */
  park() {
    if (this.closed || this.parked) return;
    void this.saveLocal();
    this.parked = true;
    this.parkedAt = Date.now();
    clearTimeout(this.uploadTimer);
    this.uploadTimer = undefined;
    this.waitingSince = 0;
    this.detach?.();
    this.detach = undefined;
    this.keptAtPark = this.d.store.getFileMeta(this.id).then(
      (m) => m?.modifiedTime,
      () => undefined,
    );
  }

  /** Volta à tela. beforeSwap: o da tela nova. */
  resume(beforeSwap?: () => Promise<void>) {
    this.d = { ...this.d, beforeSwap };
    if (this.closed || !this.parked) return;
    this.parked = false;
    this.detach = this.d.host?.attach(this);
    void this.catchUp();
  }

  /** O que pode ter mudado enquanto ela estava fora da tela. */
  private async catchUp() {
    const { store, saver } = this.d;
    try {
      const [before, meta] = await Promise.all([this.keptAtPark, store.getFileMeta(this.id)]);
      if (this.closed) return;
      if (meta) void store.patchFileMeta(this.id, { lastOpened: Date.now() }).catch(() => undefined);
      if (this.target && meta?.name) this.target = { ...this.target, name: meta.name };
      // O aparelho recebeu uma versão nova (uma pasta guardada se renovou): vale mesmo sem internet.
      if (meta && meta.modifiedTime !== before && meta.modifiedTime !== this.remoteVersion && !saver.isSending(this.id)) {
        const { name = '', parentId, modifiedTime } = meta;
        await this.ready;
        await this.refresh({ id: this.id, name, parents: parentId ? [parentId] : [], modifiedTime, mimeType: PDF_MIME });
      }
      if (this.missed || Date.now() - this.parkedAt > STALE_MS) {
        this.missed = false;
        await this.refresh();
      }
    } catch (err) {
      console.warn('Não deu para conferir a versão deste PDF', err);
    }
  }

  /** Fecha a sessão. Um envio já começado termina sozinho. */
  close() {
    if (this.closed) return;
    void this.saveLocal();
    this.closed = true;
    clearTimeout(this.draftTimer);
    clearTimeout(this.uploadTimer);
    this.detach?.();
    this.stops.forEach((fn) => fn());
    this.listeners.clear();
    if (this.state.loaded) this.d.viewer.destroy(this.state.loaded.doc);
  }
}
