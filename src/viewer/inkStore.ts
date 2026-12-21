/**
 * Traços da sessão de leitura atual, com desfazer/refazer.
 *
 * "Enviados" são traços que já foram gravados no PDF do Drive nesta sessão: continuam
 * desenhados na tela, mas não entram nos próximos envios nem no desfazer.
 */
import type { Stroke } from '../annotations/model';

type Listener = () => void;

export class InkStore {
  private strokes: Stroke[] = [];
  private redoStack: Stroke[] = [];
  private committed = new Set<string>();
  private pageListeners = new Map<number, Set<Listener>>();
  private listeners = new Set<Listener>();
  dirty = false;

  constructor(initial: Stroke[] = []) {
    this.strokes = [...initial];
    this.dirty = initial.length > 0;
  }

  forPage(page: number): Stroke[] {
    return this.strokes.filter((s) => s.page === page);
  }

  /** Traços ainda não enviados ao Drive. */
  pending(): Stroke[] {
    return this.strokes.filter((s) => !this.committed.has(s.id));
  }

  add(stroke: Stroke) {
    this.strokes.push(stroke);
    this.redoStack = [];
    this.changed([stroke.page]);
  }

  canUndo() {
    return this.strokes.some((s) => !this.committed.has(s.id));
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  undo() {
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      const s = this.strokes[i];
      if (this.committed.has(s.id)) continue;
      this.strokes.splice(i, 1);
      this.redoStack.push(s);
      this.changed([s.page]);
      return;
    }
  }

  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.strokes.push(s);
    this.changed([s.page]);
  }

  markCommitted(ids: string[]) {
    for (const id of ids) this.committed.add(id);
    this.dirty = this.pending().length > 0 ? this.dirty : false;
    this.notifyAll();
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

  private changed(pages: number[]) {
    this.dirty = true;
    for (const p of pages) this.pageListeners.get(p)?.forEach((fn) => fn());
    this.notifyAll();
  }

  private notifyAll() {
    this.listeners.forEach((fn) => fn());
  }
}
