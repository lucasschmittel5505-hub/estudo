/**
 * Anotações do app no PDF aberto, com desfazer/refazer.
 *
 * Cada mudança é um "passo": anotações que saíram e que entraram. Desfazer troca
 * uma coisa pela outra. "revision" sobe a cada mudança, para o salvamento saber
 * se algo mudou durante um envio.
 */
import type { Annotation } from './model';

type Step = { removed: Annotation[]; added: Annotation[] };
type Listener = () => void;

export class DocumentStore {
  private byId = new Map<string, Annotation>();
  private undoStack: Step[] = [];
  private redoStack: Step[] = [];
  private pageListeners = new Map<number, Set<Listener>>();
  private listeners = new Set<Listener>();
  revision = 0;
  /** Se as anotações antigas do PDF já foram lidas (só então dá para regravar tudo). */
  complete: boolean;

  constructor(initial: Annotation[] = [], complete = false) {
    for (const a of initial) this.byId.set(a.id, a);
    this.complete = complete;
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

  /** Anotações antigas lidas do PDF entram sem virar passo de desfazer. */
  loadExisting(existing: Annotation[]) {
    const pages = new Set<number>();
    for (const a of existing) {
      if (!this.byId.has(a.id)) {
        this.byId.set(a.id, a);
        pages.add(a.page);
      }
    }
    this.complete = true;
    this.revision++;
    this.notify([...pages]);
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
