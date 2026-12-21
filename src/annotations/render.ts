/**
 * Desenho das anotações como uma lista de operações simples (preencher, traçar,
 * escrever). A mesma lista alimenta a tela (canvas) e o PDF, para as duas ficarem iguais.
 */
import type { Annotation, InkAnnotation, Pt, ShapeAnnotation } from './model';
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

/**
 * Versão do desenho dos traços. Traços gravados com uma versão anterior são
 * regravados no PDF no próximo envio (a aparência deles melhora nos outros apps).
 */
export const RENDER_VERSION = 2;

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
          paths: a.rects.map((r) => [
            { x: r[0], y: r[1] },
            { x: r[2], y: r[1] },
            { x: r[2], y: r[3] },
            { x: r[0], y: r[3] },
          ]),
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
