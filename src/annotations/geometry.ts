/**
 * Geometria das ferramentas: borracha, apagar riscando e segurar para endireitar.
 * Funções puras, cobertas por testes.
 */
import {
  annotationBounds,
  boundsOfPoints,
  type Annotation,
  type Bounds,
  type InkAnnotation,
  type InkPoint,
  type Pt,
} from './model';
import { easePressure, INK_VERSION, inkLength, shapePaths } from './render';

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

/** Distância (em pontos) que não conta: um corte já feito não se refaz a cada movimento. */
const TOUCH = 1e-3;

/** Parte do trecho a-b (de 0 a 1) que fica dentro do círculo, ou null se não passa por ele. */
function insideCircle(a: Pt, b: Pt, c: Pt, r: number): [number, number] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (!len2) return null;
  const mid = ((c.x - a.x) * dx + (c.y - a.y) * dy) / len2;
  const off2 = (a.x + mid * dx - c.x) ** 2 + (a.y + mid * dy - c.y) ** 2;
  if (off2 >= r * r) return null;
  const half = Math.sqrt((r * r - off2) / len2);
  const t0 = Math.max(0, mid - half);
  const t1 = Math.min(1, mid + half);
  return (t1 - t0) * Math.sqrt(len2) > TOUCH ? [t0, t1] : null;
}

const lengthOf = (pts: Pt[]) => pts.reduce((sum, p, i) => sum + (i ? Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0), 0);

/** Pedaço que sobra menor que isto (em pontos) é farelo: sai junto. */
const CRUMB = 5;

/**
 * Borracha por área num traço de tinta: tira o que está dentro do círculo e devolve os
 * pedaços que sobraram (cada um vira um traço novo), com a aparência que já tinham.
 */
export function eraseInkArea(a: InkAnnotation, center: Pt, radius: number, newId: () => string): InkAnnotation[] | null {
  const r = radius + a.width / 2;
  const pts = a.points;
  // Pressão alisada e distância até cada ponto: é delas que sai a espessura.
  const ease: number[] = [];
  const along: number[] = [];
  // Caminho com os cruzamentos exatos com o círculo: seg é o trecho (até o ponto seg) e t a
  // parte dele; t = 1 é o próprio ponto. keep diz se o lugar fica.
  const path: { seg: number; t: number; x: number; y: number; keep: boolean }[] = [];
  pts.forEach((p, i) => {
    const q = pts[i - 1] ?? p;
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    ease.push(i ? easePressure(ease[i - 1], p.pressure) : p.pressure);
    along.push(i ? along[i - 1] + d : 0);
    const inside = i ? insideCircle(q, p, center, r) : null;
    if (inside) {
      const at = (t: number, keep: boolean) => path.push({ seg: i, t, x: q.x + (p.x - q.x) * t, y: q.y + (p.y - q.y) * t, keep });
      const [t0, t1] = inside;
      if (t0 * d > TOUCH) at(t0, true);
      at((t0 + t1) / 2, false);
      if ((1 - t1) * d > TOUCH) at(t1, true);
    }
    path.push({ seg: i, t: 1, x: p.x, y: p.y, keep: Math.hypot(p.x - center.x, p.y - center.y) > r - TOUCH });
  });
  if (path.every((p) => p.keep)) return null;

  const tapered = a.tool !== 'highlighter' && (a.rv ?? 0) >= INK_VERSION;
  const own = tapered ? inkLength(pts) : 0;
  const [before, after] = a.cut ?? [0, 0];
  const out: InkAnnotation[] = [];
  for (let i = 0; i < path.length; i++) {
    if (!path[i].keep) continue;
    const from = i;
    while (i + 1 < path.length && path[i + 1].keep) i++;
    if (i === from) continue;
    const [first, last] = [path[from], path[i]];
    // O pedaço começa com a pressão alisada que o traço tinha ali: a espessura segue igual.
    const start = { x: first.x, y: first.y, pressure: first.t < 1 ? ease[first.seg - 1] : ease[first.seg] };
    const inside = path.slice(from + 1, i + 1).filter((p) => p.t === 1).map((p) => pts[p.seg]);
    const points: InkPoint[] = [start, ...inside];
    if (last.t < 1) points.push({ x: last.x, y: last.y, pressure: pts[last.seg].pressure });
    if (lengthOf(points) < Math.min(CRUMB, Math.max(a.width * 1.5, radius * 0.4))) continue;
    const piece: InkAnnotation = { ...a, id: newId(), points };
    if (tapered) {
      const length = inkLength(points);
      const back = pts[first.seg - 1];
      const at = first.t < 1 ? along[first.seg - 1] + Math.hypot(first.x - back.x, first.y - back.y) : along[first.seg];
      // As contas partem da ponta original que o pedaço ainda tem: ela não se mexe.
      const lead = from === 0 ? 0 : i === path.length - 1 ? own - length : (own * at) / (along[along.length - 1] || 1);
      const lost = i === path.length - 1 ? 0 : own - length - lead;
      piece.cut = [before + Math.max(0, lead), after + Math.max(0, lost)];
    }
    out.push(piece);
  }
  return out;
}

/** Idas e voltas mínimas de um rabisco de apagar (um "m" tem 5 ou 6). */
const SCRIBBLE_PASSES = 7;
/** Comprimento mínimo de cada passada, em pixels da tela. */
const SCRIBBLE_LENGTH = 24;
/** Quanto cada passada pode se afastar da anterior: parte do comprimento e pixels da tela. */
const SCRIBBLE_DRIFT = 0.09;
const SCRIBBLE_GAP = 6;
/** Tempo máximo por passada. */
const SCRIBBLE_PASS_MS = 300;
/** Parte do que está embaixo que o rabisco precisa cobrir. */
const COVER_INK = 0.6;
const COVER_HIGHLIGHT = 0.4;

/**
 * Rabisco de apagar: muitas idas e voltas longas, retas, parecidas e quase umas sobre
 * as outras. Escrita ("m", "ww", "minimum") também vai e volta, mas anda para o lado a
 * cada perna da letra. Na dúvida, é escrita: um traço a mais se desfaz, letra apagada irrita.
 * scale: pixels da tela por ponto do PDF.
 */
export function isScribble(points: Pt[], durationMs: number, scale: number): boolean {
  if (points.length < 8) return false;
  // Direção das passadas: média dos trechos, com ida e volta valendo a mesma (ângulo dobrado).
  let c = 0;
  let s = 0;
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x;
    const dy = points[i].y - points[i - 1].y;
    const d = Math.hypot(dx, dy);
    if (!d) continue;
    c += (dx * dx - dy * dy) / d;
    s += (2 * dx * dy) / d;
    length += d;
  }
  const angle = Math.atan2(s, c) / 2;
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const along = points.map((p) => p.x * ux + p.y * uy);
  const across = points.map((p) => p.y * ux - p.x * uy);
  const range = (v: number[]) => v.reduce((m, x) => Math.max(m, x), -Infinity) - v.reduce((m, x) => Math.min(m, x), Infinity);
  const extent = range(along);

  // Passadas: de um ponto de virada ao outro (tremido pequeno não é virada).
  const slack = extent * 0.2;
  const passes: number[] = [];
  let turn = along[0];
  let peak = along[0];
  let dir = 0;
  for (const v of along) {
    if (!dir) {
      if (Math.abs(v - turn) > slack) {
        dir = Math.sign(v - turn);
        peak = v;
      }
    } else if ((v - peak) * dir > 0) peak = v;
    else if ((peak - v) * dir > slack) {
      passes.push(Math.abs(peak - turn));
      turn = peak;
      peak = v;
      dir = -dir;
    }
  }
  if (dir) passes.push(Math.abs(peak - turn));

  const typical = [...passes].sort((a, b) => a - b)[passes.length >> 1] ?? 0;
  const long = passes.filter((l) => l >= typical * 0.6).length;
  const drift = range(across) / long;
  return (
    long >= SCRIBBLE_PASSES &&
    long >= passes.length * 0.8 &&
    typical * scale >= SCRIBBLE_LENGTH &&
    extent <= typical * 1.7 &&
    drift <= typical * SCRIBBLE_DRIFT &&
    drift * scale <= SCRIBBLE_GAP &&
    length <= passes.reduce((sum, l) => sum + l, 0) * 1.25 &&
    durationMs <= passes.length * SCRIBBLE_PASS_MS
  );
}

/** Pontos espalhados pela anotação, para medir quanto dela foi coberta. */
function samples(a: Annotation, step: number): Pt[] {
  const out: Pt[] = [];
  if (a.kind === 'highlight') {
    for (const [x0, y0, x1, y1] of a.rects) {
      const nx = Math.min(60, Math.max(1, Math.ceil((x1 - x0) / step)));
      const ny = Math.min(8, Math.max(1, Math.ceil((y1 - y0) / step)));
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) out.push({ x: x0 + ((x1 - x0) * (i + 0.5)) / nx, y: y0 + ((y1 - y0) * (j + 0.5)) / ny });
    }
    return out;
  }
  const { paths, closed } = annotationLines(a);
  for (const path of paths) {
    out.push(path[0]);
    for (let i = 1; i < path.length + (closed ? 1 : 0); i++) {
      const p = path[i - 1];
      const q = path[i % path.length];
      const n = Math.min(200, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / step));
      for (let k = 1; k <= n; k++) out.push({ x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n });
    }
  }
  return out;
}

/** Anotações que o rabisco cobriu de verdade: encostar ou cruzar não basta. */
export function hitByScribble(annotations: Annotation[], scribble: Pt[], tolerance: number): string[] {
  const area = boundsOfPoints(scribble, tolerance);
  return annotations
    .filter((a) => {
      const b = annotationBounds(a);
      if (b[0] > area[2] || b[2] < area[0] || b[1] > area[3] || b[3] < area[1]) return false;
      const reach = tolerance + (a.kind === 'highlight' ? 0 : annotationLines(a).reach);
      const pts = samples(a, tolerance);
      const covered = pts.filter((p) => inBounds(p, area, reach) && distToPolyline(p, scribble) <= reach).length;
      return covered >= pts.length * (a.kind === 'highlight' ? COVER_HIGHLIGHT : COVER_INK);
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
