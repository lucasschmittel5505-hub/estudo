/**
 * Toques curtos do leitor: um dedo (tela cheia), dois (desfazer) e três (refazer).
 * A mão apoiada para escrever também encosta e sai: na dúvida, não é toque.
 */

/** Contato maior que isto (raio, em pixels) é palma, não ponta de dedo. */
export const FINGER = 32;
/** Os dedos de um toque de propósito descem quase juntos, ficam parados e saem logo. */
const TOGETHER_MS = 120;
const TAP_MS = 250;
const MULTI_TAP_MS = 320;
const SLOP = 8;
const MULTI_SLOP = 12;
/** Depois da caneta, a mão ainda se ajeita na tela. */
export const UNDO_REST_MS = 1000;
export const TAP_REST_MS = 2000;

export type Contact = { id: number; x: number; y: number; r: number };
export type Tap = { count: number; x: number; y: number };

export class TapWatch {
  private down = new Map<number, Contact>();
  private start = 0;
  private count = 0;
  private sinceWriting = 0;
  /** Não vale mais, até todos os dedos saírem. */
  private off = false;

  /** touches: todos os contatos; fresh: quantos acabaram de descer; still: a página estava parada. */
  begin(now: number, touches: Contact[], fresh: number, sinceWriting: number, still: boolean) {
    if (touches.length === fresh) {
      this.down.clear();
      this.start = now;
      this.count = 0;
      this.sinceWriting = sinceWriting;
      this.off = false;
    }
    for (const t of touches) if (!this.down.has(t.id)) this.down.set(t.id, t);
    this.count = Math.max(this.count, touches.length);
    if (now - this.start > TOGETHER_MS || touches.some((t) => t.r > FINGER)) this.off = true;
    // Um dedo que só parou a rolagem não é toque; dois dedos juntos são.
    if (this.count === 1 && !still) this.sinceWriting = Math.min(this.sinceWriting, UNDO_REST_MS);
  }

  move(touches: Contact[]) {
    const slop = this.count > 1 ? MULTI_SLOP : SLOP;
    for (const t of touches) {
      const from = this.down.get(t.id);
      if (from && Math.hypot(t.x - from.x, t.y - from.y) > slop) this.off = true;
      // A palma às vezes encosta de lado e só depois se assenta.
      if (t.r > FINGER) this.off = true;
    }
  }

  /** A caneta ou a pinça tomou a vez. */
  forget() {
    this.off = true;
  }

  /** Um dedo saiu; left: quantos ficaram. Devolve o toque quando o último sai. */
  end(now: number, left: number): Tap | null {
    if (left > 0 || !this.count) return null;
    const { count, off, sinceWriting } = this;
    const points = [...this.down.values()];
    const time = now - this.start;
    this.count = 0;
    this.down.clear();
    if (off) return null;
    if (time >= (count === 1 ? TAP_MS : MULTI_TAP_MS)) return null;
    if (sinceWriting < (count === 1 ? TAP_REST_MS : UNDO_REST_MS)) return null;
    return { count, x: points.reduce((s, p) => s + p.x, 0) / points.length, y: points.reduce((s, p) => s + p.y, 0) / points.length };
  }
}
