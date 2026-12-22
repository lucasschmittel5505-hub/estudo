/**
 * Movimento do grifo enquanto ele é feito: a tinta escorre com a ponta da caneta, as linhas
 * já passadas se completam deslizando e, ao soltar, a borda se acomoda na palavra.
 *
 * É só aparência: o grifo gravado sai de textChars.ts e não espera por nada daqui.
 *
 * Cada borda é mostrada em "alvo + desvio". O alvo da borda viva é a própria caneta (sem
 * atraso); quando um alvo salta (troca de linha, encaixe na palavra), o salto vira desvio,
 * que se desfaz suavemente. Assim nada estala, mesmo com a caneta em movimento.
 */
import type { Bounds } from '../annotations/model';

/** Uma faixa do grifo (uma por linha de texto), medida ao longo da linha. */
export type Strip = {
  /** Identidade da faixa entre um movimento e outro. */
  key: unknown;
  a: number;
  b: number;
  /** Borda que segue a caneta. */
  live: 'a' | 'b' | null;
  /** De onde a tinta sai quando a faixa aparece (e para onde volta se ela sair). */
  origin: number;
  rect: (a: number, b: number) => Bounds;
  /** Quanto vale um pixel da tela nesta medida. */
  px: number;
};

/** O desvio cai a 5% em cerca de 120 ms. */
const SLIDE_TAU = 40;
export const SETTLE_MS = 160;
/** Tinta fresca: cor a mais enquanto a caneta está na tela; some no assentamento. */
const FRESH = 0.6;
/** Ultrapasse máximo do assentamento, em pixels. */
const OVERSHOOT_PX = 1.2;
const SPRING = 0.7;
const SPRING_PEAK = (4 * SPRING ** 3) / (27 * (SPRING + 1) ** 2);

type Moving = Strip & { da: number; db: number; gone: boolean };

/** Quanto falta do caminho (1 no começo, 0 no fim), passando um tiquinho do ponto se for curto. */
function remaining(t: number, distancePx: number) {
  const s = Math.abs(distancePx) * SPRING_PEAK > OVERSHOOT_PX ? 0 : SPRING;
  const x = t - 1;
  return -((s + 1) * x ** 3 + s * x ** 2);
}

export class HighlightFlow {
  private strips = new Map<unknown, Moving>();
  private last = 0;
  private moving = false;
  private settling: { start: number; from: Map<Moving, [number, number]> } | null = null;
  /** Cor a mais agora (0 a 1). */
  fresh: number;

  /** still: sem animações (preferência do aparelho). A borda continua seguindo a caneta. */
  constructor(private still = false) {
    this.fresh = still ? 0 : FRESH;
  }

  /** Novos alvos. slide: a borda viva também desliza até o alvo (a previsão errou e recua). */
  aim(next: Strip[], now: number, slide = false) {
    if (!this.moving) this.last = now;
    const seen = new Set<unknown>();
    for (const n of next) {
      seen.add(n.key);
      const old = this.strips.get(n.key);
      const shown = old ? { a: old.a + old.da, b: old.b + old.db } : { a: n.origin, b: n.origin };
      const follows = (edge: 'a' | 'b') => !!old && !old.gone && !slide && n.live === edge && old.live === edge;
      this.strips.set(n.key, {
        ...n,
        da: this.still ? 0 : follows('a') ? old!.da : shown.a - n.a,
        db: this.still ? 0 : follows('b') ? old!.db : shown.b - n.b,
        gone: false,
      });
    }
    for (const s of [...this.strips.values()]) if (!seen.has(s.key) && !s.gone) this.leave(s);
    this.refresh();
  }

  private leave(s: Moving) {
    s.da += s.a - s.origin;
    s.db += s.b - s.origin;
    s.a = s.b = s.origin;
    s.live = null;
    s.gone = true;
    if (this.still) this.strips.delete(s.key);
  }

  /** A caneta subiu: cada faixa vai até o limite definitivo (as que não ficaram, recolhem). */
  settle(finals: Map<unknown, [number, number]>, now: number) {
    for (const s of [...this.strips.values()]) {
      const f = finals.get(s.key);
      if (!f) {
        if (!s.gone) this.leave(s);
        continue;
      }
      s.da = this.still ? 0 : s.a + s.da - f[0];
      s.db = this.still ? 0 : s.b + s.db - f[1];
      [s.a, s.b] = f;
      s.live = null;
      s.gone = false;
    }
    this.settling = { start: now, from: new Map([...this.strips.values()].map((s) => [s, [s.da, s.db]])) };
    this.moving = !this.still;
  }

  /** Avança até agora. Devolve se ainda há movimento. */
  step(now: number): boolean {
    if (!this.moving) return false;
    if (this.settling) {
      const t = Math.min(1, Math.max(0, (now - this.settling.start) / SETTLE_MS));
      for (const [s, [da, db]] of this.settling.from) {
        s.da = da * remaining(t, da / s.px);
        s.db = db * remaining(t, db / s.px);
      }
      this.fresh = FRESH * (1 - t) ** 2;
      this.moving = t < 1;
      return this.moving;
    }
    const k = Math.exp(-Math.max(8, now - this.last) / SLIDE_TAU);
    this.last = now;
    for (const s of [...this.strips.values()]) {
      s.da = Math.abs(s.da * k) < 0.2 * s.px ? 0 : s.da * k;
      s.db = Math.abs(s.db * k) < 0.2 * s.px ? 0 : s.db * k;
      if (s.gone && !s.da && !s.db) this.strips.delete(s.key);
    }
    this.refresh();
    return this.moving;
  }

  private refresh() {
    this.moving = [...this.strips.values()].some((s) => s.da !== 0 || s.db !== 0);
  }

  rects(): Bounds[] {
    const out: Bounds[] = [];
    for (const s of this.strips.values()) {
      const a = s.a + s.da;
      const b = s.b + s.db;
      if (b - a > 0.2 * s.px) out.push(s.rect(a, b));
    }
    return out;
  }
}

export const FADE_MS = 100;
/** Quanto resta (1 a 0) de algo apagado em start. */
export const fadeLeft = (start: number, now: number) => 1 - Math.min(1, Math.max(0, (now - start) / FADE_MS));
