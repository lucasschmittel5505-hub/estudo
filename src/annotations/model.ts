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

export function annotationBounds(a: Annotation): Bounds {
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

/** Aplica uma transformação a todos os pontos (mover/redimensionar no laço). */
export function mapAnnotation(a: Annotation, f: (p: Pt) => Pt, widthScale = 1): Annotation {
  switch (a.kind) {
    case 'ink':
      return { ...a, width: a.width * widthScale, points: a.points.map((p) => ({ ...f(p), pressure: p.pressure })) };
    case 'shape':
      return { ...a, width: a.width * widthScale, points: a.points.map(f) };
    case 'tape':
      return { ...a, width: a.width * widthScale, points: [f(a.points[0]), f(a.points[1])] };
    case 'highlight':
      return {
        ...a,
        rects: a.rects.map((r) => {
          const p = f({ x: r[0], y: r[1] });
          const q = f({ x: r[2], y: r[3] });
          return [Math.min(p.x, q.x), Math.min(p.y, q.y), Math.max(p.x, q.x), Math.max(p.y, q.y)] as Bounds;
        }),
      };
    case 'text': {
      const tl = f({ x: a.x, y: a.y });
      const br = f({ x: a.x + a.width, y: a.y });
      return { ...a, x: tl.x, y: tl.y, width: Math.abs(br.x - tl.x), fontSize: a.fontSize * widthScale };
    }
  }
}
