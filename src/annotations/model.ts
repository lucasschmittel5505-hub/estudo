/**
 * Formato das anotações do app. Todas as coordenadas são da página do PDF
 * (pontos tipográficos, com y crescendo para cima, como no próprio PDF).
 */
export type Pt = { x: number; y: number };
export type InkPoint = Pt & { pressure: number };

export type InkTool = 'pen' | 'pencil' | 'highlighter';
export type ShapeKind = 'line' | 'arrow' | 'rect' | 'ellipse' | 'triangle';

type Base = {
  id: string;
  /** Índice da página, começando em 0. */
  page: number;
  /** Cor no formato #rrggbb. */
  color: string;
  createdAt: number;
  /**
   * Anotação feita em outro programa (PDF Expert, Preview...), importada para poder
   * ser apagada no app: guarda a assinatura do objeto original (tipo e posição).
   */
  foreign?: string;
  /** Versão do desenho com que foi gravada no PDF (ver RENDER_VERSION). */
  rv?: number;
};

export type InkAnnotation = Base & {
  kind: 'ink';
  tool: InkTool;
  /** Espessura em pontos do PDF. */
  width: number;
  points: InkPoint[];
  /**
   * Pedaço que sobrou da borracha: quanto do traço original havia antes e depois dele
   * (em pontos). Assim só as pontas originais são afinadas, e não as do corte.
   */
  cut?: [before: number, after: number];
};

export type ShapeAnnotation = Base & {
  kind: 'shape';
  shape: ShapeKind;
  tool: InkTool;
  width: number;
  /**
   * line/arrow: início e fim; rect/ellipse: dois cantos opostos; triangle: três vértices.
   */
  points: Pt[];
  fill: boolean;
};

export type TextAnnotation = Base & {
  kind: 'text';
  /** Canto superior esquerdo da caixa. */
  x: number;
  y: number;
  /** Largura da caixa (as linhas já vêm quebradas). */
  width: number;
  fontSize: number;
  lines: string[];
};

/** Fita de esconder: uma faixa reta que cobre um trecho e some com um toque. */
export type TapeAnnotation = Base & {
  kind: 'tape';
  points: [Pt, Pt];
  width: number;
};

export type Bounds = [minX: number, minY: number, maxX: number, maxY: number];

/** Grifo de texto (como o do PDF Expert): retângulos sobre as letras, um por linha. */
export type HighlightAnnotation = Base & {
  kind: 'highlight';
  rects: Bounds[];
};

export type Annotation = InkAnnotation | ShapeAnnotation | TextAnnotation | TapeAnnotation | HighlightAnnotation;

export const TEXT_LINE_HEIGHT = 1.25;

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return [0, 0, 0];
  return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
}

export function boundsOfPoints(points: Pt[], pad = 0): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return [minX - pad, minY - pad, maxX + pad, maxY + pad];
}

export function textBox(a: TextAnnotation): Bounds {
  const h = Math.max(1, a.lines.length) * a.fontSize * TEXT_LINE_HEIGHT;
  return [a.x, a.y - h, a.x + a.width, a.y];
}

const boundsCache = new WeakMap<Annotation, Bounds>();

/** Caixa da anotação. As anotações nunca mudam por dentro (são trocadas), então guarda a conta. */
export function annotationBounds(a: Annotation): Bounds {
  let b = boundsCache.get(a);
  if (!b) boundsCache.set(a, (b = computeBounds(a)));
  return b;
}

function computeBounds(a: Annotation): Bounds {
  switch (a.kind) {
    case 'text':
      return textBox(a);
    case 'tape':
      return boundsOfPoints(a.points, a.width / 2);
    case 'shape':
      return boundsOfPoints(a.points, a.width + (a.shape === 'arrow' ? a.width * 4 : 0));
    case 'ink':
      return boundsOfPoints(a.points, a.width * (a.tool === 'highlighter' ? 0.6 : 1.2));
    case 'highlight':
      return boundsOfPoints(a.rects.flatMap((r) => [{ x: r[0], y: r[1] }, { x: r[2], y: r[3] }]));
  }
}
