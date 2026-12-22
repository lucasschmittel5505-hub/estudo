/**
 * Desenho das anotações como uma lista de operações simples (preencher, traçar,
 * escrever). A mesma lista alimenta a tela (canvas) e o PDF, para as duas ficarem iguais.
 */
import type { Annotation, Bounds, InkAnnotation, Pt, ShapeAnnotation } from './model';
import { TEXT_LINE_HEIGHT } from './model';

export type PathOp = {
  type: 'fill' | 'stroke';
  /** Subcaminhos; cada um é uma lista de pontos. */
  paths: Pt[][];
  closed: boolean;
  /** Curvas suaves entre os pontos (traços à mão) ou retas (formas). */
  smooth: boolean;
  color: string;
  opacity: number;
  width?: number;
  cap?: 'round' | 'butt' | 'square';
  multiply?: boolean;
};

export type TextOp = {
  type: 'text';
  /** Linha de base de cada linha de texto. */
  lines: { text: string; x: number; y: number }[];
  fontSize: number;
  color: string;
};

/**
 * Traço de caneta: trechos curvos (quadráticos), cada grupo com uma espessura.
 * É exatamente o que a tela desenha enquanto a caneta anda, então o traço não
 * muda de cara ao levantar a caneta, nem na tela nem no PDF.
 */
export type PenOp = {
  type: 'pen';
  groups: PenGroup[];
  color: string;
  opacity: number;
};
export type PenGroup = { width: number; start: Pt; segs: [ctrl: Pt, end: Pt][] };

export type RenderOp = PathOp | TextOp | PenOp;

export const TOOL_STYLE = {
  pen: { opacity: 1 },
  pencil: { opacity: 0.82 },
  highlighter: { opacity: 0.38 },
} as const;

export const TAPE_ALPHA = 1;
/** Grifo de texto: cor cheia com "multiplicar" (a letra continua preta por baixo). */
export const HIGHLIGHT_ALPHA = 0.85;

/** Canto do grifo, em parte da altura da linha (2 a 3 pixels no texto comum). */
const HIGHLIGHT_CORNER = 0.16;
/** Faixas a menos disto (em pontos) são vizinhas: o canto entre elas fica reto, sem falha. */
const TOUCHING = 0.3;
const CORNER_STEPS = 4;

/** Contorno de cada faixa do grifo, com os cantos soltos levemente arredondados. */
export function highlightPaths(rects: Bounds[]): Pt[][] {
  return rects.map(([x0, y0, x1, y1], i) => {
    const radius = Math.max(0, Math.min(x1 - x0, y1 - y0, 40)) * HIGHLIGHT_CORNER;
    const path: Pt[] = [];
    // Volta no mesmo sentido em todas: onde se cruzam, o preenchimento é um só.
    const corners = [
      [x0, y0, 1, 1],
      [x1, y0, -1, 1],
      [x1, y1, -1, -1],
      [x0, y1, 1, -1],
    ];
    corners.forEach(([x, y, sx, sy], c) => {
      const joined = rects.some((q, j) => j !== i && x >= q[0] - TOUCHING && x <= q[2] + TOUCHING && y >= q[1] - TOUCHING && y <= q[3] + TOUCHING);
      if (joined || radius < 0.05) return void path.push({ x, y });
      for (let k = 0; k <= CORNER_STEPS; k++) {
        const t = Math.PI * (1 + c / 2 + k / CORNER_STEPS / 2);
        path.push({ x: x + radius * (sx + Math.cos(t)), y: y + radius * (sy + Math.sin(t)) });
      }
    });
    return path;
  });
}

/**
 * Versão do desenho dos traços. Traços gravados com uma versão anterior são
 * regravados no PDF no próximo envio (a aparência deles melhora nos outros apps).
 */
export const RENDER_VERSION = 2;
/**
 * Desenho dos traços novos: pontas afinadas e pressão mais macia (PenShape). Os traços
 * das versões anteriores continuam como eram, e não são regravados por causa dela.
 */
export const INK_VERSION = 3;

/** Pressão alisada (só depende dos pontos anteriores: o traço ao vivo e o final batem). */
const PRESSURE_EASE = 0.3;

/** Diâmetro do traço na pressão p, arredondado em degraus (para agrupar trechos iguais). */
export function penDiameter(width: number, pressure: number) {
  const d = width * (0.7 + 0.8 * Math.min(1, Math.max(0, pressure)));
  const step = Math.max(0.04, width * 0.05);
  return Math.max(step, Math.round(d / step) * step);
}

export type PenSegment = { start: Pt; ctrl: Pt; end: Pt; width: number };

/**
 * Trecho i do traço (i >= 1): do meio do trecho anterior ao meio do atual, curvando
 * no ponto i-1. O primeiro começa no primeiro ponto. ease guarda a pressão alisada.
 */
export function penSegment(pts: InkPointLike[], i: number, width: number, ease: number): PenSegment {
  const a = pts[i - 1];
  const b = pts[i];
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const start = i === 1 ? a : { x: (pts[i - 2].x + a.x) / 2, y: (pts[i - 2].y + a.y) / 2 };
  return { start, ctrl: a, end: mid, width: penDiameter(width, ease) };
}

/** Ponta final: do meio do último trecho até o último ponto. */
export function penTail(pts: InkPointLike[], width: number, ease: number): PenSegment | null {
  const n = pts.length;
  if (n < 2) return null;
  const a = pts[n - 2];
  const b = pts[n - 1];
  const start = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  return { start, ctrl: b, end: b, width: penDiameter(width, ease) };
}

export const easePressure = (prev: number, next: number) => prev + (next - prev) * PRESSURE_EASE;

type InkPointLike = Pt & { pressure: number };

const penCache = new WeakMap<InkAnnotation, PenGroup[]>();

/** Grupos do traço inteiro (trechos seguidos com a mesma espessura viram um caminho só). */
export function penGroups(a: InkAnnotation): PenGroup[] {
  const hit = penCache.get(a);
  if (hit) return hit;
  if ((a.rv ?? 0) >= INK_VERSION) {
    const shaped = shapeGroups(a.points, a.width, a.cut);
    penCache.set(a, shaped);
    return shaped;
  }
  const pts = a.points;
  const groups: PenGroup[] = [];
  if (pts.length === 0) return groups;
  let ease = pts[0].pressure;
  if (pts.length === 1) {
    const p = pts[0];
    groups.push({ width: penDiameter(a.width, ease), start: p, segs: [[p, { x: p.x + 0.01, y: p.y }]] });
  }
  const push = (s: PenSegment) => {
    const last = groups[groups.length - 1];
    const joined = last && Math.abs(last.width - s.width) < 1e-6 && near(lastEnd(last), s.start);
    if (joined) last.segs.push([s.ctrl, s.end]);
    else groups.push({ width: s.width, start: s.start, segs: [[s.ctrl, s.end]] });
  };
  for (let i = 1; i < pts.length; i++) {
    ease = easePressure(ease, pts[i].pressure);
    push(penSegment(pts, i, a.width, ease));
  }
  const tail = penTail(pts, a.width, ease);
  if (tail) push(tail);
  penCache.set(a, groups);
  return groups;
}

// ------------------------------------------------------------ traço com pontas afinadas

/** Trecho curvo com a distância percorrida no começo e no fim dele. */
type Piece = { start: Pt; ctrl: Pt; end: Pt; d0: number; d1: number; ease: number };

/** Espessura nas pontas, em parte da normal. */
const TIP = 0.6;
/** Comprimento da ponta afinada, em pontos. */
const tipLength = (width: number) => Math.min(4 * width, 8);
/** Até este comprimento o traço fica cheio (pingo do i, vírgula, acento). */
const fullLength = (width: number) => Math.min(8 * width, 14);
const TIP_STEPS = 6;
/** Tamanho máximo de um grupo: os já fechados não mudam mais enquanto a caneta anda. */
const GROUP_SEGS = 16;
const GROUP_LENGTH = 24;

/** Pressão com curva macia: igual à de antes na mão normal, sem exagero no leve e no forte. */
const softPressure = (p: number) => 0.786 * Math.min(1, Math.max(0, p)) ** 0.8;

const midOf = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/**
 * Traço que se forma ponto a ponto. O começo que já não muda sai em settled() e é
 * desenhado uma vez só; o resto, com a ponta afinada, sai em rest() a cada movimento.
 * Somados, são exatamente os grupos do traço final: nada muda ao levantar a caneta.
 */
export class PenShape {
  private last: InkPointLike | null = null;
  private at: Pt | null = null;
  private ease = 0;
  private total = 0;
  private pieces: Piece[] = [];
  private group: PenGroup | null = null;
  private groupLength = 0;

  /** cut: comprimento que a borracha tirou antes e depois (ver InkAnnotation.cut). */
  constructor(
    private width: number,
    private cut: readonly [number, number] = [0, 0],
  ) {}

  add(p: InkPointLike) {
    if (!this.last) {
      this.ease = p.pressure;
      this.at = p;
    } else {
      this.ease = easePressure(this.ease, p.pressure);
      this.piece(this.last, midOf(this.last, p));
    }
    this.last = p;
  }

  length() {
    const [a, b] = [this.at, this.last];
    return a && b ? this.total + Math.hypot(b.x - a.x, b.y - a.y) : 0;
  }

  private piece(ctrl: Pt, end: Pt) {
    const start = this.at!;
    const chord = Math.hypot(end.x - start.x, end.y - start.y);
    const around = Math.hypot(ctrl.x - start.x, ctrl.y - start.y) + Math.hypot(end.x - ctrl.x, end.y - ctrl.y);
    const d0 = this.total;
    this.total += (chord + around) / 2;
    this.pieces.push({ start, ctrl, end, d0, d1: this.total, ease: this.ease });
    this.at = end;
  }

  /** Grupos que ficaram prontos desde a última vez (não dependem do que ainda vem). */
  settled(): PenGroup[] {
    const out: PenGroup[] = [];
    if (this.total < 2 * fullLength(this.width)) return out;
    const limit = this.total - tipLength(this.width);
    let n = 0;
    while (n < this.pieces.length && this.pieces[n].d1 <= limit) this.lay(this.pieces[n++], out);
    this.pieces.splice(0, n);
    return out;
  }

  /** O que falta desenhar se o traço terminasse aqui (extra: até a caneta e a previsão). */
  rest(extra: InkPointLike[] = []): PenGroup[] {
    const c = new PenShape(this.width, this.cut);
    c.last = this.last;
    c.at = this.at;
    c.ease = this.ease;
    c.total = this.total;
    c.pieces = [...this.pieces];
    c.group = this.group && { ...this.group, segs: [...this.group.segs] };
    c.groupLength = this.groupLength;
    for (const p of extra) c.add(p);
    if (!c.last) return [];
    if (!c.total) {
      const p = c.last;
      return [{ width: c.round(c.diameter(c.ease)), start: p, segs: [[p, { x: p.x + 0.01, y: p.y }]] }];
    }
    c.piece(c.last, c.last);
    const out: PenGroup[] = [];
    for (const p of c.pieces) c.lay(p, out);
    if (c.group) out.push(c.group);
    return out;
  }

  private diameter = (pressure: number) => this.width * (0.7 + 0.8 * softPressure(pressure));
  private round(d: number) {
    const step = Math.max(0.04, this.width * 0.05);
    return Math.max(step, Math.round(d / step) * step);
  }

  /** Parte da espessura a d pontos do começo. */
  private taper(d: number) {
    const full = fullLength(this.width);
    const [before, after] = this.cut;
    const strength = Math.min(1, Math.max(0, (before + this.total + after - full) / full));
    const near = Math.min(1, Math.max(0, Math.min(before + d, this.total - d + after) / tipLength(this.width)));
    return 1 - (1 - TIP) * strength * (1 - near) ** 2;
  }

  /** Põe um trecho no grupo aberto, em pedaços menores nas pontas. closed recebe os grupos fechados. */
  private lay(p: Piece, closed: PenGroup[]) {
    const tip = tipLength(this.width);
    const length = p.d1 - p.d0;
    const cuts = [0];
    const [before, after] = this.cut;
    const split = (d: number) => {
      const t = (d - p.d0) / length;
      if (t > cuts[cuts.length - 1] + 1e-6 && t < 1 - 1e-6) cuts.push(t);
    };
    for (let k = 1; k <= TIP_STEPS; k++) split((tip * k) / TIP_STEPS - before);
    for (let k = 0; k < TIP_STEPS; k++) split(this.total + after - tip + (tip * k) / TIP_STEPS);
    cuts.push(1);
    for (let k = 1; k < cuts.length; k++) {
      const [t0, t1] = [cuts[k - 1], cuts[k]];
      const on = (t: number) => lerp(lerp(p.start, p.ctrl, t), lerp(p.ctrl, p.end, t), t);
      const whole = cuts.length === 2;
      const start = whole ? p.start : on(t0);
      const end = whole ? p.end : on(t1);
      const ctrl = whole ? p.ctrl : lerp(lerp(p.start, p.ctrl, t0), lerp(p.ctrl, p.end, t0), t1);
      const width = this.round(this.diameter(p.ease) * this.taper(p.d0 + (length * (t0 + t1)) / 2));
      const g = this.group;
      if (!g || Math.abs(g.width - width) > 1e-6 || g.segs.length >= GROUP_SEGS || this.groupLength >= GROUP_LENGTH) {
        if (g) closed.push(g);
        this.group = { width, start, segs: [] };
        this.groupLength = 0;
      }
      this.group!.segs.push([ctrl, end]);
      this.groupLength += length * (t1 - t0);
    }
  }
}

/** Todos os grupos de um traço pronto. */
export function shapeGroups(points: InkPointLike[], width: number, cut?: readonly [number, number]): PenGroup[] {
  const shape = new PenShape(width, cut);
  for (const p of points) shape.add(p);
  return shape.rest();
}

/** Comprimento do traço, na mesma medida usada para afinar as pontas. */
export function inkLength(points: InkPointLike[]): number {
  const shape = new PenShape(1);
  for (const p of points) shape.add(p);
  return shape.length();
}

const lastEnd = (g: PenGroup) => g.segs[g.segs.length - 1][1];
const near = (p: Pt, q: Pt) => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;

export function ellipsePoints(a: Pt, b: Pt, segments = 48): Pt[] {
  const cx = (a.x + b.x) / 2;
  const cy = (a.y + b.y) / 2;
  const rx = Math.abs(b.x - a.x) / 2;
  const ry = Math.abs(b.y - a.y) / 2;
  return Array.from({ length: segments }, (_, i) => {
    const t = (i / segments) * Math.PI * 2;
    return { x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) };
  });
}

/** Contorno de uma forma como polígono/linhas (também usado no laço e na borracha). */
export function shapePaths(a: ShapeAnnotation): { paths: Pt[][]; closed: boolean } {
  const [p, q, r] = a.points;
  switch (a.shape) {
    case 'line':
      return { paths: [[p, q]], closed: false };
    case 'arrow': {
      const ang = Math.atan2(q.y - p.y, q.x - p.x);
      const len = Math.max(a.width * 4, 8);
      const head = (s: number) => ({ x: q.x - len * Math.cos(ang + s), y: q.y - len * Math.sin(ang + s) });
      return { paths: [[p, q], [head(0.45), q, head(-0.45)]], closed: false };
    }
    case 'rect':
      return { paths: [[p, { x: q.x, y: p.y }, q, { x: p.x, y: q.y }]], closed: true };
    case 'ellipse':
      return { paths: [ellipsePoints(p, q)], closed: true };
    case 'triangle':
      return { paths: [[p, q, r ?? q]], closed: true };
  }
}

export function renderOps(a: Annotation): RenderOp[] {
  switch (a.kind) {
    case 'ink': {
      if (a.tool === 'highlighter') {
        return [
          {
            type: 'stroke',
            paths: [a.points],
            closed: false,
            smooth: true,
            color: a.color,
            opacity: TOOL_STYLE.highlighter.opacity,
            width: a.width,
            cap: a.points.length === 2 ? 'butt' : 'round',
            multiply: true,
          },
        ];
      }
      return [{ type: 'pen', groups: penGroups(a), color: a.color, opacity: TOOL_STYLE[a.tool].opacity }];
    }
    case 'shape': {
      const { paths, closed } = shapePaths(a);
      const style = TOOL_STYLE[a.tool];
      const ops: RenderOp[] = [];
      if (a.fill && closed) {
        ops.push({ type: 'fill', paths, closed: true, smooth: false, color: a.color, opacity: 0.22, multiply: true });
      }
      ops.push({
        type: 'stroke',
        paths,
        closed,
        smooth: false,
        color: a.color,
        opacity: style.opacity,
        width: a.width,
        cap: 'round',
        multiply: a.tool === 'highlighter',
      });
      return ops;
    }
    case 'text':
      return [
        {
          type: 'text',
          fontSize: a.fontSize,
          color: a.color,
          lines: a.lines.map((text, i) => ({
            text,
            x: a.x,
            y: a.y - a.fontSize * (0.95 + i * TEXT_LINE_HEIGHT),
          })),
        },
      ];
    case 'highlight':
      return [
        {
          type: 'fill',
          paths: highlightPaths(a.rects),
          closed: true,
          smooth: false,
          color: a.color,
          opacity: HIGHLIGHT_ALPHA,
          multiply: true,
        },
      ];
    case 'tape':
      return [
        {
          type: 'stroke',
          paths: [a.points],
          closed: false,
          smooth: false,
          color: a.color,
          opacity: TAPE_ALPHA,
          width: a.width,
          cap: 'butt',
        },
      ];
  }
}
