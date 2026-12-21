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
  private undoStack: Step[] = [];
  private redoStack: Step[] = [];
  private pageListeners = new Map<number, Set<Listener>>();
  private listeners = new Set<Listener>();
  /** O que está no arquivo do Drive (para saber o que mudou desde então). */
  private baseline = new Map<string, Annotation>();
  /** Traços do app gravados com um desenho antigo: vão junto no próximo envio. */
  private stale = new Set<string>();
  revision = 0;
  /** Se as anotações do PDF já foram lidas (antes disso não dá para saber o que mudou). */
  complete: boolean;

  constructor(initial: Annotation[] = [], complete = false) {
    for (const a of initial) this.byId.set(a.id, a);
    this.complete = complete;
  }

  /**
   * Anotações lidas do PDF (o que está no Drive), mais as mudanças guardadas no
   * aparelho que ainda não foram enviadas. Nada disso vira passo de desfazer.
   */
  loadFromFile(existing: Annotation[], pending?: Changes) {
    const pages = new Set<number>();
    this.baseline = new Map(existing.map((a) => [a.id, a]));
    this.stale = new Set(
      existing
        .filter((a) => a.kind === 'ink' && a.tool !== 'highlighter' && !a.foreign && (a.rv ?? 0) < RENDER_VERSION)
        .map((a) => a.id),
    );
    for (const a of existing) {
      if (!this.byId.has(a.id)) {
        this.byId.set(a.id, a);
        pages.add(a.page);
      }
    }
    if (pending) {
      for (const d of pending.deletes) {
        const a = this.byId.get(d.id);
        if (a) pages.add(a.page);
        this.byId.delete(d.id);
      }
      for (const a of pending.upserts) {
        this.byId.set(a.id, a);
        pages.add(a.page);
      }
    }
    this.complete = true;
    this.revision++;
    this.notify([...pages]);
  }

  /** O que mudou em relação ao arquivo do Drive. */
  changes(): Changes {
    const upserts = this.all().filter((a) => this.baseline.get(a.id) !== a);
    const deletes = [...this.baseline.values()]
      .filter((a) => !this.byId.has(a.id))
      .map((a) => (a.id.startsWith(FOREIGN) && a.foreign ? { id: a.id, sig: a.foreign } : { id: a.id }));
    // Se já vai haver envio, aproveita para regravar os traços com desenho antigo.
    if ((upserts.length || deletes.length) && this.stale.size) {
      for (const id of this.stale) {
        const a = this.byId.get(id);
        if (!a || this.baseline.get(id) !== a) continue;
        const fresh = { ...a, rv: RENDER_VERSION };
        this.byId.set(id, fresh);
        upserts.push(fresh);
      }
      this.stale.clear();
    }
    return { upserts, deletes };
  }

  /** Depois de enviar: o que foi enviado passa a ser o que está no Drive. */
  markSynced(sent: Changes) {
    for (const d of sent.deletes) this.baseline.delete(d.id);
    for (const a of sent.upserts) this.baseline.set(a.id, a);
  }

  all(): Annotation[] {
    return [...this.byId.values()];
  }

  get(id: string) {
    return this.byId.get(id);
  }

  forPage(page: number): Annotation[] {
    return this.all().filter((a) => a.page === page);
  }

  apply(step: Step, record = true) {
    if (step.removed.length === 0 && step.added.length === 0) return;
    for (const a of step.removed) this.byId.delete(a.id);
    for (const a of step.added) this.byId.set(a.id, a);
    if (record) {
      this.undoStack.push(step);
      if (this.undoStack.length > 200) this.undoStack.shift();
      this.redoStack = [];
    }
    this.revision++;
    this.notify([...step.removed, ...step.added].map((a) => a.page));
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
        this.apply({ removed, added }, false);
      },
      commit: () => {
        const removed = [...originals.values()].filter((a): a is Annotation => !!a);
        const added = [...originals.keys()].map((id) => this.byId.get(id)).filter((a): a is Annotation => !!a);
        const same = removed.length === added.length && removed.every((a, i) => a === added[i]);
        if (same) return;
        this.undoStack.push({ removed, added });
        this.redoStack = [];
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
    this.apply({ removed: step.added, added: step.removed }, false);
    this.redoStack.push(step);
  }

  redo() {
    const step = this.redoStack.pop();
    if (!step) return;
    this.apply(step, false);
    this.undoStack.push(step);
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

  /** Avisa as páginas afetadas sem mudar nada (por exemplo, ao mostrar/esconder fitas). */
  touch(pages: number[]) {
    this.notify(pages);
  }

  private notify(pages: number[]) {
    for (const p of new Set(pages)) this.pageListeners.get(p)?.forEach((fn) => fn());
    this.listeners.forEach((fn) => fn());
  }
}
