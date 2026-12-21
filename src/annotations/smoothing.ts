/**
 * Alisamento dos pontos da caneta enquanto o traço é feito.
 *
 * Cada ponto novo é puxado um pouco em direção ao anterior (média móvel exponencial),
 * o que tira o tremido da mão sem atrasar muito a ponta do traço. No fim, o último
 * ponto real é acrescentado, para o traço terminar exatamente onde a caneta saiu.
 */
export type Pt = { x: number; y: number; pressure: number };

export class Streamliner {
  private last: Pt | null = null;
  private raw: Pt | null = null;

  /** factor: 0 = sem alisamento; 0,5 = bem alisado. */
  constructor(
    private factor = 0.35,
    private minDistance = 0.6,
  ) {}

  /** Recebe um ponto bruto; devolve o ponto alisado, ou null se ele for perto demais do anterior. */
  push(p: Pt): Pt | null {
    this.raw = p;
    if (!this.last) {
      this.last = p;
      return p;
    }
    const t = 1 - this.factor;
    const next = {
      x: this.last.x + (p.x - this.last.x) * t,
      y: this.last.y + (p.y - this.last.y) * t,
      pressure: this.last.pressure + (p.pressure - this.last.pressure) * t,
    };
    if (Math.hypot(next.x - this.last.x, next.y - this.last.y) < this.minDistance) return null;
    this.last = next;
    return next;
  }

  /** Ponto final: o último ponto real, se ele ainda não foi alcançado. */
  end(): Pt | null {
    if (!this.raw || !this.last) return null;
    if (Math.hypot(this.raw.x - this.last.x, this.raw.y - this.last.y) < 0.3) return null;
    return this.raw;
  }
}
