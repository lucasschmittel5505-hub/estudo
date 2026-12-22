/**
 * Geometria das ferramentas: borracha, apagar riscando e segurar para endireitar.
 * Funções puras, cobertas por testes.
 */
import {
  annotationBounds,
  type Annotation,
  type Bounds,
  type InkAnnotation,
  type InkPoint,
  type Pt,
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

/** Linhas que representam a anotação (para apagar). */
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

/**
 * O traço é quase uma reta? Decide se segurar a caneta parada no fim o endireita.
 * minLength afasta letras e riscos curtos. O tremido do fim, com a caneta parada,
 * não pesa: o que conta é o quanto os pontos fogem da reta entre as pontas.
 */
export function isNearlyStraight(points: Pt[], minLength: number): boolean {
  if (points.length < 3) return false;
  const a = points[0];
  const b = points[points.length - 1];
  const chord = Math.hypot(b.x - a.x, b.y - a.y);
  if (chord < minLength) return false;
  // Onde a caneta chegou ao fim (dali em diante é só tremor).
  let arrived = points.length - 1;
  while (arrived > 1 && Math.hypot(points[arrived - 1].x - b.x, points[arrived - 1].y - b.y) < 6) arrived--;
  let length = 0;
  let off = 0;
  for (let i = 1; i < points.length; i++) {
    if (i <= arrived) length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    off = Math.max(off, distToSegment(points[i], a, b));
  }
  return off <= chord * 0.07 && chord / length > 0.85;
}

/** Encaixa a reta na horizontal ou na vertical quando falta pouco (em graus). */
export function snapLine(from: Pt, to: Pt, degrees = 4): Pt {
  const dx = Math.abs(to.x - from.x);
  const dy = Math.abs(to.y - from.y);
  const limit = Math.tan((degrees * Math.PI) / 180);
  if (dy <= dx * limit) return { x: to.x, y: from.y };
  if (dx <= dy * limit) return { x: from.x, y: to.y };
  return to;
}
