import { describe, expect, it } from 'vitest';

import type { Bounds } from '../annotations/model';
import { HighlightFlow, SETTLE_MS, type Strip } from './highlightFlow';

const strip = (key: string, a: number, b: number, live: Strip['live'] = null, origin = 0): Strip => ({ key, a, b, live, origin, rect: (u0, u1): Bounds => [u0, 0, u1, 10], px: 1 });
const ends = (f: HighlightFlow) => f.rects().map((r) => [r[0], r[2]]);
const run = (f: HighlightFlow, from: number, ms: number) => {
  let t = from;
  while (t < from + ms) f.step((t += 16));
  return t;
};

describe('movimento do grifo', () => {
  it('a borda viva está sempre na caneta, sem atraso', () => {
    const f = new HighlightFlow();
    f.aim([strip('l1', 0, 0, 'b')], 0);
    for (let x = 0; x <= 200; x += 7) {
      f.aim([strip('l1', 0, x, 'b')], x);
      if (x) expect(ends(f)).toEqual([[0, x]]);
    }
  });

  it('ao trocar de linha, a anterior se completa deslizando em uns 120 ms', () => {
    const f = new HighlightFlow();
    f.aim([strip('l1', 0, 0, 'b')], 0);
    f.aim([strip('l1', 0, 100, 'b')], 10);
    f.aim([strip('l1', 0, 300), strip('l2', 0, 120, 'b')], 20);
    expect(ends(f)[0]).toEqual([0, 100]); // nada salta
    const seen = [100];
    for (let t = 36; t <= 148; t += 16) {
      f.step(t);
      seen.push(ends(f)[0][1]);
    }
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThan(seen[i - 1]);
    expect(seen[seen.length - 1]).toBeGreaterThan(285);
    run(f, 148, 300);
    expect(ends(f)).toEqual([[0, 300], [0, 120]]);
  });

  it('voltar a caneta recolhe a linha que saiu', () => {
    const f = new HighlightFlow();
    f.aim([strip('l1', 0, 300), strip('l2', 0, 80, 'b')], 0);
    run(f, 0, 400);
    f.aim([strip('l1', 0, 90, 'b')], 400);
    run(f, 400, 400);
    expect(ends(f)).toEqual([[0, 90]]);
  });

  it('ao soltar, acomoda na palavra passando no máximo 1,2 pixel, e termina exato', () => {
    for (const jump of [4, 15, 60, 400]) {
      const f = new HighlightFlow();
      f.aim([strip('l1', 0, 100, 'b', 100)], 0);
      run(f, 0, 400);
      f.settle(new Map([['l1', [0, 100 + jump]]]), 1000);
      expect(ends(f)[0][1]).toBeCloseTo(100);
      let peak = 0;
      for (let t = 1000; t < 1000 + SETTLE_MS; t += 4) {
        expect(f.step(t)).toBe(true);
        peak = Math.max(peak, ends(f)[0][1]);
      }
      expect(peak).toBeLessThanOrEqual(100 + jump + 1.2);
      expect(f.step(1000 + SETTLE_MS)).toBe(false);
      expect(ends(f)).toEqual([[0, 100 + jump]]);
      expect(f.fresh).toBe(0);
    }
  });

  it('com menos movimento, não há animação', () => {
    const f = new HighlightFlow(true);
    f.aim([strip('l1', 0, 50, 'b')], 0);
    f.aim([strip('l1', 0, 300), strip('l2', 0, 70, 'b')], 10);
    expect(ends(f)).toEqual([[0, 300], [0, 70]]);
    f.settle(new Map([['l1', [0, 300]]]), 20);
    expect(f.step(36)).toBe(false);
    expect(ends(f)).toEqual([[0, 300]]);
  });
});
