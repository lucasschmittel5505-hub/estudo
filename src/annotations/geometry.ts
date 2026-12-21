/**
 * Geometria das ferramentas: borracha, laço, apagar riscando, formas e marca-texto
 * que gruda no texto. Funções puras, cobertas por testes.
 */
import {
  annotationBounds,
  type Annotation,
  type Bounds,
  type InkAnnotation,
  type InkPoint,
  type Pt,
  type ShapeKind,
} from './model';
import { shapePaths } from './render';

export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function distToPolyline(p: Pt, pts: Pt[], closed = false): number {
  if (pts.length === 1) return Math.hypot(p.x - pts[0].x, p.y - pts[0].y);
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) d = Math.min(d, distToSegment(p, pts[i - 1], pts[i]));
  if (closed && pts.length > 2) d = Math.min(d, distToSegment(p, pts[pts.length - 1], pts[0]));
  return d;
}

function inBounds(p: Pt, b: Bounds, pad = 0) {
  return p.x >= b[0] - pad && p.x <= b[2] + pad && p.y >= b[1] - pad && p.y <= b[3] + pad;
}

export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Linhas que representam a anotação (para tocar, apagar e selecionar). */
export function annotationLines(a: Annotation): { paths: Pt[][]; closed: boolean; reach: number } {
  switch (a.kind) {
    case 'ink':
      return { paths: [a.points], closed: false, reach: a.width / 2 };
    case 'shape': {
      const s = shapePaths(a);
      return { ...s, reach: a.width / 2 };
    }
    case 'tape':
      return { paths: [a.points], closed: false, reach: a.width / 2 };
    case 'highlight':
      return {
        paths: a.rects.map((r) => [
          { x: r[0], y: r[1] },
          { x: r[2], y: r[1] },
          { x: r[2], y: r[3] },
          { x: r[0], y: r[3] },
        ]),
        closed: true,
        reach: 0,
      };
    case 'text': {
      const [x0, y0, x1, y1] = annotationBounds(a);
      return {
        paths: [[{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]],
        closed: true,
        reach: 0,
      };
    }
  }
}

/** Se um toque/borracha de raio `radius` em `p` encosta na anotação. */
export function hitTest(a: Annotation, p: Pt, radius: number): boolean {
  if (!inBounds(p, annotationBounds(a), radius)) return false;
  if (a.kind === 'text') return true;
  if (a.kind === 'highlight') return a.rects.some((r) => inBounds(p, r, radius));
  const filledShape = a.kind === 'shape' && a.fill && ['rect', 'ellipse', 'triangle'].includes(a.shape);
  const lines = annotationLines(a);
  for (const path of lines.paths) {
    if (filledShape && pointInPolygon(p, path)) return true;
    if (distToPolyline(p, path, lines.closed) <= radius + lines.reach) return true;
  }
  return false;
}

/**
 * Borracha por área num traço de tinta: tira os pontos dentro do círculo e devolve
 * os pedaços que sobraram (cada um vira um traço novo).
 */
export function eraseInkArea(a: InkAnnotation, center: Pt, radius: number, newId: () => string): InkAnnotation[] | null {
  const r = radius + a.width / 2;
  // Pontos extras nos trechos longos, para a borracha cortar no lugar certo.
  const dense: InkPoint[] = [];
  for (let i = 0; i < a.points.length; i++) {
    const p = a.points[i];
    if (i > 0) {
      const q = a.points[i - 1];
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      const steps = Math.floor(d / Math.max(1, radius / 2));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        dense.push({ x: q.x + (p.x - q.x) * t, y: q.y + (p.y - q.y) * t, pressure: q.pressure + (p.pressure - q.pressure) * t });
      }
    }
    dense.push(p);
  }
  const keep = dense.map((p) => Math.hypot(p.x - center.x, p.y - center.y) > r);
  if (keep.every(Boolean)) return null;
  const pieces: InkPoint[][] = [];
  let cur: InkPoint[] = [];
  dense.forEach((p, i) => {
    if (keep[i]) cur.push(p);
    else if (cur.length) {
      pieces.push(cur);
      cur = [];
    }
  });
  if (cur.length) pieces.push(cur);
  return pieces.filter((pts) => pts.length >= 2).map((points) => ({ ...a, id: newId(), points }));
}

/** Anotações selecionadas pelo laço: as que têm a maior parte dentro do contorno. */
export function selectWithLasso(annotations: Annotation[], lasso: Pt[]): string[] {
  if (lasso.length < 3) return [];
  return annotations
    .filter((a) => {
      const pts = annotationLines(a).paths.flat();
      if (pts.length === 0) return false;
      const inside = pts.filter((p) => pointInPolygon(p, lasso)).length;
      return inside / pts.length >= 0.5;
    })
    .map((a) => a.id);
}

/**
 * Rabisco de apagar: vai e volta várias vezes, rápido, num espaço pequeno.
 * Retorna true se o traço parece um rabisco (zigue-zague), não escrita.
 */
export function isScribble(points: Pt[], durationMs: number): boolean {
  if (points.length < 8 || durationMs > 1800) return false;
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  const [x0, y0, x1, y1] = annotationBoundsOfPts(points);
  const w = x1 - x0;
  const h = y1 - y0;
  const major = Math.max(w, h);
  if (major < 6) return false;
  // Conta inversões de direção no eixo principal do rabisco.
  const horizontal = w >= h;
  let reversals = 0;
  let lastSign = 0;
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    const d = horizontal ? points[i].x - points[i - 1].x : points[i].y - points[i - 1].y;
    acc += d;
    if (Math.abs(acc) < major * 0.15) continue;
    const sign = Math.sign(acc);
    if (lastSign !== 0 && sign !== lastSign) reversals++;
    lastSign = sign;
    acc = 0;
  }
  return reversals >= 4 && length > major * 3.5;
}

function annotationBoundsOfPts(points: Pt[]): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return [minX, minY, maxX, maxY];
}

/** Anotações atingidas por um rabisco de apagar. */
export function hitByScribble(annotations: Annotation[], scribble: Pt[], tolerance: number): string[] {
  return annotations
    .filter((a) => {
      let hits = 0;
      for (const p of scribble) if (hitTest(a, p, tolerance)) hits++;
      return hits >= Math.max(2, scribble.length * 0.08);
    })
    .map((a) => a.id);
}

/** Simplificação de Ramer–Douglas–Peucker. */
export function simplify(points: Pt[], epsilon: number): Pt[] {
  if (points.length < 3) return points;
  let maxD = 0;
  let index = 0;
  const a = points[0];
  const b = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i++) {
    const d = distToSegment(points[i], a, b);
    if (d > maxD) {
      maxD = d;
      index = i;
    }
  }
  if (maxD <= epsilon) return [a, b];
  const left = simplify(points.slice(0, index + 1), epsilon);
  const right = simplify(points.slice(index), epsilon);
  return [...left.slice(0, -1), ...right];
}

export type RecognizedShape = { shape: ShapeKind; points: Pt[] };

/**
 * "Segurar para endireitar": transforma um traço feito à mão na forma certinha
 * mais parecida (linha, triângulo, retângulo ou elipse).
 */
export function recognizeShape(points: Pt[]): RecognizedShape | null {
  if (points.length < 2) return null;
  const [x0, y0, x1, y1] = annotationBoundsOfPts(points);
  const diag = Math.hypot(x1 - x0, y1 - y0);
  if (diag < 4) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const closed = Math.hypot(last.x - first.x, last.y - first.y) < diag * 0.25;
  if (!closed) return { shape: 'line', points: [first, last] };

  let corners = simplify(points, diag * 0.07);
  // Junta o último vértice ao primeiro, já que o traço é fechado.
  if (corners.length > 2 && Math.hypot(corners[0].x - corners[corners.length - 1].x, corners[0].y - corners[corners.length - 1].y) < diag * 0.25) {
    corners = corners.slice(0, -1);
  }
  if (corners.length === 3) return { shape: 'triangle', points: corners };
  if (corners.length === 4) return { shape: 'rect', points: [{ x: x0, y: y0 }, { x: x1, y: y1 }] };
  return { shape: 'ellipse', points: [{ x: x0, y: y0 }, { x: x1, y: y1 }] };
}

/** Caixa de uma linha de texto da página, em coordenadas do PDF. */
export type TextLineBox = { x0: number; x1: number; y0: number; y1: number };

/**
 * Marca-texto que gruda no texto: um traço quase horizontal sobre uma linha de texto
 * vira uma faixa reta, na altura da linha, cobrindo só o trecho com texto.
 */
export function snapHighlight(points: Pt[], lines: TextLineBox[]): { points: [Pt, Pt]; width: number } | null {
  if (points.length < 2 || lines.length === 0) return null;
  const [x0, y0, x1, y1] = annotationBoundsOfPts(points);
  if (x1 - x0 < 4 || y1 - y0 > (x1 - x0) * 0.35) return null;
  const midY = points.reduce((s, p) => s + p.y, 0) / points.length;
  let best: TextLineBox | null = null;
  let bestScore = Infinity;
  for (const line of lines) {
    const overlapX = Math.min(x1, line.x1) - Math.max(x0, line.x0);
    if (overlapX <= 0) continue;
    const h = line.y1 - line.y0;
    const cy = (line.y0 + line.y1) / 2;
    const dy = Math.abs(midY - cy);
    if (dy > h * 0.9) continue;
    if (dy < bestScore) {
      bestScore = dy;
      best = line;
    }
  }
  if (!best) return null;
  const cy = (best.y0 + best.y1) / 2;
  const sx = Math.max(x0, best.x0);
  const ex = Math.min(x1, best.x1);
  if (ex - sx < 2) return null;
  return { points: [{ x: sx, y: cy }, { x: ex, y: cy }], width: (best.y1 - best.y0) * 1.1 };
}
