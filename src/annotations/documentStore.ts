/**
 * Anotações do app no PDF aberto, com desfazer/refazer.
 *
 * Cada mudança é um "passo": anotações que saíram e que entraram. Desfazer troca
 * uma coisa pela outra. "revision" sobe a cada mudança, para o salvamento saber
 * se algo mudou durante um envio.
 */
import type { Annotation } from './model';
import { RENDER_VERSION } from './render';

/** Prefixo dos ids de anotações de outros programas (ver pdfAnnotations.ts). */
const FOREIGN = 'ext:';

export type Changes = { upserts: Annotation[]; deletes: { id: string; sig?: string }[] };

type Step = { removed: Annotation[]; added: Annotation[] };
type Listener = () => void;

export class DocumentStore {
  private byId = new Map<string, Annotation>();
  /** As mesmas anotações por página, para não varrer o PDF todo a cada traço. */
  private pages = new Map<number, Map<string, Annotation>>();
  private pageLists = new Map<number, Annotation[]>();
  private undoStack: Step[] = [];
  private redoStack: Step[] = [];
  private pageListeners = new Map<number, Set<Listener>>();
  private listeners = new Set<Listener>();
  /** O que está no arquivo do Drive (para saber o que mudou desde então). */
  private baseline = new Map<string, Annotation>();
  /** Traços do app gravados com um desenho antigo: vão junto no próximo envio. */
  private stale = new Set<string>();
  /**
   * Ids já enviados sem confirmação do Drive: podem estar lá ou não. Até um envio
   * confirmado, vão sempre em changes(), como mudança (se existem) ou exclusão (se não).
   */
  private uncertain = new Set<string>();
  revision = 0;
  /** Se as anotações do PDF já foram lidas (antes disso não dá para saber o que mudou). */
  complete: boolean;

  constructor(initial: Annotation[] = [], complete = false) {
    for (const a of initial) this.put(a);
    this.complete = complete;
  }

  /**
   * Anotações lidas do PDF (o que está no Drive), mais as mudanças guardadas no
   * aparelho que ainda não foram enviadas. Nada disso vira passo de desfazer.
   */
  loadFromFile(existing: Annotation[], pending?: Changes, uncertain: Iterable<string> = []) {
    for (const id of uncertain) this.uncertain.add(id);
    const pages = new Set<number>();
    this.baseline = new Map(existing.map((a) => [a.id, a]));
    this.stale = new Set(
      existing
        .filter((a) => a.kind === 'ink' && a.tool !== 'highlighter' && !a.foreign && (a.rv ?? 0) < RENDER_VERSION)
        .map((a) => a.id),
    );
    for (const a of existing) {
      if (!this.byId.has(a.id)) {
        this.put(a);
        pages.add(a.page);
      }
    }
    if (pending) {
      for (const d of pending.deletes) {
        const a = this.byId.get(d.id);
        if (a) pages.add(a.page);
        this.drop(d.id);
      }
      for (const a of pending.upserts) {
        this.put(a);
        pages.add(a.page);
      }
    }
    this.complete = true;
    this.revision++;
    this.notify([...pages]);
  }

  /**
   * Troca o arquivo de base por uma versão mais nova do Drive, mantendo o que foi feito
   * aqui e ainda não foi enviado, e também os passos de desfazer.
   */
  rebase(existing: Annotation[]) {
    const mine = this.changes();
    const pages = new Set(this.all().map((a) => a.page));
    this.byId.clear();
    this.pages.clear();
    this.pageLists.clear();
    this.loadFromFile(existing, mine);
    this.notify([...pages]);
  }

  /** O que mudou em relação ao arquivo do Drive. */
  changes(): Changes {
    const upserts = this.all().filter((a) => this.baseline.get(a.id) !== a || this.uncertain.has(a.id));
    const deletes = [...this.baseline.values()]
      .filter((a) => !this.byId.has(a.id))
      .map((a) => (a.id.startsWith(FOREIGN) && a.foreign ? { id: a.id, sig: a.foreign } : { id: a.id }));
    for (const id of this.uncertain) if (!this.byId.has(id) && !this.baseline.has(id)) deletes.push({ id });
    // Se já vai haver envio, aproveita para regravar os traços com desenho antigo.
    if ((upserts.length || deletes.length) && this.stale.size) {
      for (const id of this.stale) {
        const a = this.byId.get(id);
        if (!a || this.baseline.get(id) !== a || this.uncertain.has(id)) continue;
        const fresh = { ...a, rv: RENDER_VERSION };
        this.put(fresh);
        upserts.push(fresh);
      }
      this.stale.clear();
    }
    return { upserts, deletes };
  }

  /** Um envio começou: estas anotações podem chegar ao Drive mesmo que ele não confirme. */
  markSending(sent: Changes) {
    for (const a of [...sent.upserts, ...sent.deletes]) this.uncertain.add(a.id);
  }

  /** Envio confirmado: o que foi enviado passa a ser o que está no Drive. */
  markSynced(sent: Changes) {
    this.uncertain.clear();
    for (const d of sent.deletes) this.baseline.delete(d.id);
    for (const a of sent.upserts) {
      // O enviado veio do rascunho gravado (uma cópia): se é igual ao daqui, vale o daqui.
      const mine = this.byId.get(a.id);
      this.baseline.set(a.id, mine && JSON.stringify(mine) === JSON.stringify(a) ? mine : a);
    }
  }

  all(): Annotation[] {
    return [...this.byId.values()];
  }

  get(id: string) {
    return this.byId.get(id);
  }

  forPage(page: number): Annotation[] {
    let list = this.pageLists.get(page);
    if (!list) this.pageLists.set(page, (list = [...(this.pages.get(page)?.values() ?? [])]));
    return list;
  }

  private put(a: Annotation) {
    const old = this.byId.get(a.id);
    if (old && old.page !== a.page) this.drop(a.id);
    this.byId.set(a.id, a);
    let page = this.pages.get(a.page);
    if (!page) this.pages.set(a.page, (page = new Map()));
    page.set(a.id, a);
    this.pageLists.delete(a.page);
  }

  private drop(id: string) {
    const old = this.byId.get(id);
    if (!old) return;
    this.byId.delete(id);
    this.pages.get(old.page)?.delete(id);
    this.pageLists.delete(old.page);
  }

  /** quiet: avisa só as páginas (no meio de um arrasto, o resto espera o fim). */
  apply(step: Step, record = true, quiet = false) {
    if (step.removed.length === 0 && step.added.length === 0) return;
    for (const a of step.removed) this.drop(a.id);
    for (const a of step.added) this.put(a);
    if (record) {
      this.undoStack.push(step);
      if (this.undoStack.length > 200) this.undoStack.shift();
      this.redoStack = [];
    }
    this.revision++;
    this.notify([...step.removed, ...step.added].map((a) => a.page), quiet);
  }

  add(...annotations: Annotation[]) {
    this.apply({ removed: [], added: annotations });
  }

  remove(ids: string[]) {
    const removed = ids.map((id) => this.byId.get(id)).filter((a): a is Annotation => !!a);
    this.apply({ removed, added: [] });
  }

  /** Troca anotações por versões novas (mover, mudar cor, borracha por área). */
  replace(removedIds: string[], added: Annotation[]) {
    const removed = removedIds.map((id) => this.byId.get(id)).filter((a): a is Annotation => !!a);
    this.apply({ removed, added });
  }

  /**
   * Várias mudanças aplicadas na hora (para ver o efeito enquanto arrasta ou apaga),
   * que viram um único passo de desfazer no commit().
   */
  batch() {
    const originals = new Map<string, Annotation | null>();
    const remember = (id: string) => {
      if (!originals.has(id)) originals.set(id, this.byId.get(id) ?? null);
    };
    return {
      replace: (removedIds: string[], added: Annotation[]) => {
        removedIds.forEach(remember);
        added.forEach((a) => remember(a.id));
        const removed = removedIds.map((id) => this.byId.get(id)).filter((a): a is Annotation => !!a);
        this.apply({ removed, added }, false, true);
      },
      commit: () => {
        const removed = [...originals.values()].filter((a): a is Annotation => !!a);
        const added = [...originals.keys()].map((id) => this.byId.get(id)).filter((a): a is Annotation => !!a);
        const same = removed.length === added.length && removed.every((a, i) => a === added[i]);
        if (same) return;
        this.undoStack.push({ removed, added });
        if (this.undoStack.length > 200) this.undoStack.shift();
        this.redoStack = [];
        // Avisa os botões de desfazer e refazer (as páginas já estão desenhadas).
        this.notify([]);
      },
    };
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  undo() {
    const step = this.undoStack.pop();
    if (!step) return;
    // Empilha antes de avisar: os botões leem canRedo() no aviso.
    this.redoStack.push(step);
    this.apply({ removed: step.added, added: step.removed }, false);
  }

  redo() {
    const step = this.redoStack.pop();
    if (!step) return;
    this.undoStack.push(step);
    this.apply(step, false);
  }

  subscribePage(page: number, fn: Listener): () => void {
    let set = this.pageListeners.get(page);
    if (!set) this.pageListeners.set(page, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(pages: number[], quiet = false) {
    for (const p of new Set(pages)) this.pageListeners.get(p)?.forEach((fn) => fn());
    if (!quiet) this.listeners.forEach((fn) => fn());
  }
}
