/**
 * Desenho das anotações como uma lista de operações simples (preencher, traçar,
 * escrever). A mesma lista alimenta a tela (canvas) e o PDF, para as duas ficarem iguais.
 */
import { getStroke } from 'perfect-freehand';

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

export type RenderOp = PathOp | TextOp;

export const TOOL_STYLE = {
  pen: { opacity: 1 },
  pencil: { opacity: 0.82 },
  highlighter: { opacity: 0.38 },
} as const;

export const TAPE_ALPHA = 1;
/** Grifo de texto: cor cheia com "multiplicar" (a letra continua preta por baixo). */
export const HIGHLIGHT_ALPHA = 0.85;

/** Contornos já calculados (redesenhar no zoom não recalcula o traço). */
const outlineCache = new WeakMap<InkAnnotation, Pt[]>();

/** Diâmetro do traço na pressão p (mesma conta do contorno final, para o traço ao vivo bater). */
export function penDiameter(width: number, pressure: number) {
  return width * 1.6 * (1 - 1.1 * (0.5 - pressure));
}

/** Contorno de um traço de caneta/lápis com espessura que varia com a pressão. */
export function inkOutline(a: InkAnnotation): Pt[] {
  const hit = outlineCache.get(a);
  if (hit) return hit;
  const out = computeOutline(a);
  outlineCache.set(a, out);
  return out;
}

function computeOutline(a: InkAnnotation): Pt[] {
  const pencil = a.tool === 'pencil';
  const outline = getStroke(
    a.points.map((p) => [p.x, p.y, p.pressure]),
    {
      size: a.width * (pencil ? 1.25 : 1.6),
      thinning: pencil ? 0.25 : 0.55,
      smoothing: 0.5,
      streamline: 0,
      simulatePressure: false,
      last: true,
      start: { cap: true },
      end: { cap: true },
    },
  );
  return outline.map(([x, y]) => ({ x, y }));
}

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
      return [
        {
          type: 'fill',
          paths: [inkOutline(a)],
          closed: true,
          smooth: true,
          color: a.color,
          opacity: TOOL_STYLE[a.tool].opacity,
        },
      ];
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
