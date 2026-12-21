import { describe, expect, it } from 'vitest';

import { Streamliner } from './smoothing';

describe('Streamliner', () => {
  it('reduz o tremido de um traço em zigue-zague', () => {
    const s = new Streamliner(0.35, 0);
    const out = [];
    for (let i = 0; i < 40; i++) {
      const p = s.push({ x: i * 4, y: i % 2 === 0 ? 0 : 6, pressure: 0.5 });
      if (p) out.push(p);
    }
    const swing = (pts: { y: number }[]) => Math.max(...pts.slice(10).map((p) => p.y)) - Math.min(...pts.slice(10).map((p) => p.y));
    expect(swing(out)).toBeLessThan(6 * 0.6);
  });

  it('termina exatamente no último ponto real', () => {
    const s = new Streamliner(0.35, 0);
    s.push({ x: 0, y: 0, pressure: 0.5 });
    s.push({ x: 50, y: 0, pressure: 0.5 });
    expect(s.end()).toEqual({ x: 50, y: 0, pressure: 0.5 });
  });

  it('ignora pontos colados no anterior', () => {
    const s = new Streamliner(0, 1);
    s.push({ x: 0, y: 0, pressure: 0.5 });
    expect(s.push({ x: 0.2, y: 0.1, pressure: 0.5 })).toBeNull();
    expect(s.push({ x: 5, y: 0, pressure: 0.5 })).not.toBeNull();
  });

  it('um toque sem movimento vira um ponto só', () => {
    const s = new Streamliner();
    expect(s.push({ x: 3, y: 3, pressure: 0.5 })).toEqual({ x: 3, y: 3, pressure: 0.5 });
    expect(s.end()).toBeNull();
  });
});
