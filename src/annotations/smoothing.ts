/**
 * Alisamento dos pontos da caneta enquanto o traço é feito.
 *
 * Cada ponto é a média do caminho num instante antes e depois dele: tira o tremido sem
 * deixar o traço para trás da mão. O que ainda depende do futuro (os últimos milésimos)
 * fica provisório e termina sempre exatamente onde a caneta está.
 *
 * Ideia do InputSmoother do pdf.js (Apache 2.0, Mozilla), por sua vez do Google Ink.
 */
export type Pt = { x: number; y: number; pressure: number };
export type TimedPt = Pt & { t: number };

/** Metade da janela da média, em ms. Maior alisa mais, mas arredonda os cantos rápidos. */
const HALF_WINDOW = 6;
/** Só completa o caminho em falhas maiores que isto, em ms: nunca mais pontos que a caneta (arquivo leve). */
const PERIOD = 20;
const MAX_DIVISIONS = 40;

const mix = (a: Pt, b: Pt, k: number): Pt => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, pressure: a.pressure + (b.pressure - a.pressure) * k });

export class InkSmoother {
  private samples: TimedPt[];
  private readonly firstTime: number;
  /** Até onde (no tempo) o traço já é definitivo, e o último ponto entregue. */
  private doneTime: number;
  private last: Pt;

  constructor(
    first: TimedPt,
    private minDistance = 0.35,
  ) {
    this.samples = [first];
    this.firstTime = this.doneTime = first.t;
    this.last = first;
  }

  /** Recebe os pontos brutos de um evento; devolve os que ficaram definitivos. */
  add(batch: TimedPt[]): Pt[] {
    if (!batch.length) return [];
    const before = this.samples[this.samples.length - 1].t;
    // Alguns navegadores dão a mesma hora a todos os pontos do evento: espalha por igual.
    const ordered = batch.every((p, i) => p.t > (i ? batch[i - 1].t : before));
    const end = Math.max(batch[batch.length - 1].t, before + batch.length * 0.5);
    batch.forEach((p, i) => this.samples.push(ordered ? p : { ...p, t: before + ((end - before) * (i + 1)) / batch.length }));

    const now = this.samples[this.samples.length - 1].t;
    const { points, time } = this.smooth(now - HALF_WINDOW);
    this.doneTime = time;
    if (points.length) this.last = points[points.length - 1];
    let old = 0;
    while (old < this.samples.length - 2 && this.samples[old + 1].t <= time - HALF_WINDOW) old++;
    if (old) this.samples.splice(0, old);
    return points;
  }

  /** O resto do traço, até a caneta. Serve de prévia e, ao soltar, de final. */
  rest(): Pt[] {
    const { points } = this.smooth(Infinity);
    const raw = this.samples[this.samples.length - 1];
    const end = points[points.length - 1] ?? this.last;
    if (Math.hypot(raw.x - end.x, raw.y - end.y) >= 0.01) points.push({ x: raw.x, y: raw.y, pressure: raw.pressure });
    return points;
  }

  private smooth(until: number): { points: Pt[]; time: number } {
    const { samples, firstTime } = this;
    const now = samples[samples.length - 1].t;
    const points: Pt[] = [];
    let time = this.doneTime;
    let last = this.last;
    for (let i = 1; i < samples.length; i++) {
      const from = samples[i - 1].t;
      const span = samples[i].t - from;
      if (samples[i].t <= this.doneTime) continue;
      const n = Math.min(MAX_DIVISIONS, Math.ceil(span / PERIOD));
      for (let k = 1; k <= n; k++) {
        const t = k === n ? samples[i].t : from + (span * k) / n;
        if (t <= this.doneTime) continue;
        if (t > until) return { points, time };
        time = t;
        // Perto das pontas a janela encolhe: o traço começa e termina onde a caneta tocou.
        const half = Math.min(HALF_WINDOW, t - firstTime, now - t);
        const p = this.average(t - half, t + half, i);
        if (Math.hypot(p.x - last.x, p.y - last.y) < this.minDistance) continue;
        points.push(p);
        last = p;
      }
    }
    return { points, time };
  }

  /** Média do caminho entre dois instantes. near: um trecho que a janela toca. */
  private average(start: number, end: number, near: number): Pt {
    const { samples } = this;
    let i = near;
    while (i > 1 && samples[i - 1].t > start) i--;
    const sum = { x: 0, y: 0, pressure: 0 };
    let total = 0;
    for (; i < samples.length && samples[i - 1].t < end; i++) {
      const a = samples[i - 1];
      const b = samples[i];
      const lo = Math.max(a.t, start);
      const hi = Math.min(b.t, end);
      if (hi <= lo) continue;
      const mid = mix(a, b, ((lo + hi) / 2 - a.t) / (b.t - a.t));
      sum.x += mid.x * (hi - lo);
      sum.y += mid.y * (hi - lo);
      sum.pressure += mid.pressure * (hi - lo);
      total += hi - lo;
    }
    if (!total) {
      const { x, y, pressure } = samples[near];
      return { x, y, pressure };
    }
    return { x: sum.x / total, y: sum.y / total, pressure: sum.pressure / total };
  }
}
