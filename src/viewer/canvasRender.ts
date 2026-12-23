/** Desenha anotações num canvas, a partir das mesmas operações usadas no PDF. */
import type { Annotation, Bounds, Pt } from '../annotations/model';
import { highlightPaths, renderOps, type PathOp, type PenGroup, type PenOp } from '../annotations/render';

export type ToCss = (p: Pt) => Pt;

function tracePath(ctx: CanvasRenderingContext2D, pts: Pt[], closed: boolean, smooth: boolean) {
  if (pts.length === 0) return;
  if (pts.length === 1) {
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[0].x + 0.01, pts[0].y);
    return;
  }
  if (!smooth || pts.length < 3) {
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    if (closed) ctx.closePath();
    return;
  }
  const mid = (a: Pt, b: Pt) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  if (closed) {
    const start = mid(pts[0], pts[1]);
    ctx.moveTo(start.x, start.y);
    for (let i = 1; i <= pts.length; i++) {
      const p = pts[i % pts.length];
      const n = pts[(i + 1) % pts.length];
      const m = mid(p, n);
      ctx.quadraticCurveTo(p.x, p.y, m.x, m.y);
    }
    ctx.closePath();
    return;
  }
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const m = mid(pts[i], pts[i + 1]);
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, m.x, m.y);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
}

function drawPathOp(ctx: CanvasRenderingContext2D, op: PathOp, toCss: ToCss, scale: number) {
  ctx.save();
  ctx.globalAlpha = op.opacity;
  ctx.beginPath();
  for (const path of op.paths) tracePath(ctx, path.map(toCss), op.closed, op.smooth);
  if (op.type === 'fill') {
    ctx.fillStyle = op.color;
    ctx.fill();
  } else {
    ctx.strokeStyle = op.color;
    ctx.lineWidth = (op.width ?? 1) * scale;
    ctx.lineCap = op.cap ?? 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  ctx.restore();
}

function drawPenOp(ctx: CanvasRenderingContext2D, op: PenOp, toCss: ToCss, scale: number) {
  ctx.save();
  ctx.globalAlpha = op.opacity;
  ctx.strokeStyle = op.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const g of op.groups) {
    ctx.lineWidth = g.width * scale;
    ctx.beginPath();
    const s = toCss(g.start);
    ctx.moveTo(s.x, s.y);
    for (const [c, e] of g.segs) {
      const cc = toCss(c);
      const ee = toCss(e);
      ctx.quadraticCurveTo(cc.x, cc.y, ee.x, ee.y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** tint: cor na tela, quando não é a gravada (papel noturno). */
export function drawAnnotation(ctx: CanvasRenderingContext2D, a: Annotation, toCss: ToCss, scale: number, tint?: string) {
  for (const plain of renderOps(a)) {
    const op = tint ? { ...plain, color: tint } : plain;
    if (op.type === 'pen') drawPenOp(ctx, op, toCss, scale);
    else if (op.type === 'text') {
      ctx.save();
      ctx.fillStyle = op.color;
      ctx.font = `${op.fontSize * scale}px Helvetica, Arial, sans-serif`;
      ctx.textBaseline = 'alphabetic';
      for (const line of op.lines) {
        const p = toCss({ x: line.x, y: line.y });
        ctx.fillText(line.text, p.x, p.y);
      }
      ctx.restore();
    } else drawPathOp(ctx, op, toCss, scale);
  }
}

/** Pedaços de um traço de caneta que ainda está sendo feito. */
export function drawPenGroups(ctx: CanvasRenderingContext2D, groups: PenGroup[], color: string, toCss: ToCss, scale: number) {
  drawPenOp(ctx, { type: 'pen', groups, color, opacity: 1 }, toCss, scale);
}

/** Área (css) ocupada por estes pedaços. */
export function penGroupsArea(groups: PenGroup[], toCss: ToCss, scale: number): Bounds {
  const b: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const g of groups) {
    const pad = (g.width * scale) / 2 + 1;
    for (const p of [g.start, ...g.segs.flat()]) {
      const q = toCss(p);
      b[0] = Math.min(b[0], q.x - pad);
      b[1] = Math.min(b[1], q.y - pad);
      b[2] = Math.max(b[2], q.x + pad);
      b[3] = Math.max(b[3], q.y + pad);
    }
  }
  return b;
}

/** Tinta translúcida nestas faixas de grifo: a cor fresca por cima do que está sendo feito, ou o que está sumindo. */
export function drawFresh(ctx: CanvasRenderingContext2D, rects: Bounds[], color: string, opacity: number, toCss: ToCss) {
  drawPathOp(ctx, { type: 'fill', paths: highlightPaths(rects), closed: true, smooth: false, color, opacity }, toCss, 1);
}

/** Junta grifos seguidos da mesma cor num só: onde se cruzam, a cor não escurece. */
export function mergeHighlights(marks: Annotation[]): Annotation[] {
  const out: Annotation[] = [];
  for (const a of marks) {
    const last = out[out.length - 1];
    if (a.kind === 'highlight' && last?.kind === 'highlight' && last.color === a.color) {
      out[out.length - 1] = { ...last, rects: [...last.rects, ...a.rects] };
    } else out.push(a);
  }
  return out;
}
