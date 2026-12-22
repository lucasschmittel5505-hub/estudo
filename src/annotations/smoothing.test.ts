import { describe, expect, it } from 'vitest';

import { InkSmoother, type TimedPt } from './smoothing';

const pt = (t: number, x: number, y = 0, pressure = 0.5): TimedPt => ({ t, x, y, pressure });

/** Passa os pontos em eventos de `size` e devolve o traço inteiro. */
function run(pts: TimedPt[], size = 2) {
  const s = new InkSmoother(pts[0]);
  const out: { x: number; y: number; pressure: number }[] = [pts[0]];
  for (let i = 1; i < pts.length; i += size) out.push(...s.add(pts.slice(i, i + size)));
  return [...out, ...s.rest()];
}
const swing = (pts: { y: number }[]) => Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y));

describe('InkSmoother', () => {
  it('reduz o tremido', () => {
    const out = run(Array.from({ length: 60 }, (_, i) => pt(i * 4, i * 2, i % 2 ? 1 : 0)));
    expect(swing(out.slice(8, -8))).toBeLessThan(0.5);
  });

  it('não fica para trás nem encurta uma reta', () => {
    const out = run(Array.from({ length: 30 }, (_, i) => pt(i * 8, i * 5)));
    expect(out[0]).toMatchObject({ x: 0, y: 0 });
    expect(out[out.length - 1]).toMatchObject({ x: 145, y: 0 });
    out.slice(1).forEach((p, i) => expect(p.x).toBeGreaterThan(out[i].x));
    expect(swing(out)).toBe(0);
  });

  it('termina exatamente onde a caneta saiu, com a pressão dela', () => {
    expect(run([pt(0, 0), pt(8, 50, 3, 0.9)]).pop()).toEqual({ x: 50, y: 3, pressure: 0.9 });
  });

  it('um toque sem movimento vira um ponto só', () => {
    expect(run([pt(0, 3)])).toHaveLength(1);
    expect(run([pt(0, 3), pt(8, 3), pt(16, 3)])).toHaveLength(1);
  });

  it('a prévia não altera o traço', () => {
    const pts = Array.from({ length: 40 }, (_, i) => pt(i * 4, i * 2, Math.sin(i / 3) * 8));
    const s = new InkSmoother(pts[0]);
    const out: unknown[] = [pts[0]];
    for (const p of pts.slice(1)) {
      out.push(...s.add([p]));
      s.rest();
    }
    expect([...out, ...s.rest()]).toEqual(run(pts, 1));
  });

  it('pontos do mesmo evento com a mesma hora não se perdem nem dão número inválido', () => {
    const pts = [pt(0, 0)];
    for (let i = 1; i <= 40; i++) pts.push(pt(Math.ceil(i / 4) * 16, i * 3, Math.sin(i / 4) * 10));
    const out = run(pts, 4);
    expect(out.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
    for (const p of pts) expect(Math.min(...out.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))).toBeLessThan(3);
    // Até um relógio parado ou que volta atrás.
    expect(run([pt(5, 0), pt(5, 10), pt(4, 20), pt(4, 30)], 1).pop()).toMatchObject({ x: 30 });
  });

  it('caneta parada por muito tempo não enche o traço de pontos', () => {
    expect(run([pt(0, 0), pt(5000, 1), pt(5008, 2)], 1).length).toBeLessThan(8);
  });
});
