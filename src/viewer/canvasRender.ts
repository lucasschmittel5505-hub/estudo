/** Desenha anotações num canvas, a partir das mesmas operações usadas no PDF. */
import type { Annotation, Pt } from '../annotations/model';
import { renderOps, type PathOp, type PenOp } from '../annotations/render';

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

export function drawAnnotation(ctx: CanvasRenderingContext2D, a: Annotation, toCss: ToCss, scale: number) {
  for (const op of renderOps(a)) {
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
