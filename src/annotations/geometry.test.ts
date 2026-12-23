import { describe, expect, it } from 'vitest';

import { makeInk, nextId } from '../test/fixtures';
import {
  eraseInkArea,
  hitByScribble,
  hitTest,
  isScribble,
  isNearlyStraight,
  snapLine,
} from './geometry';
import type { Pt } from './model';

const line = (x0: number, x1: number, y: number, n = 20) =>
  Array.from({ length: n }, (_, i) => ({ x: x0 + ((x1 - x0) * i) / (n - 1), y, pressure: 0.5 }));

describe('borracha', () => {
  it('por traço: encosta e acerta; longe, não', () => {
    const a = makeInk(0, { points: line(0, 100, 50) });
    expect(hitTest(a, { x: 50, y: 52 }, 3)).toBe(true);
    expect(hitTest(a, { x: 50, y: 70 }, 3)).toBe(false);
  });

  it('por área: corta o traço no meio em dois pedaços', () => {
    const a = makeInk(0, { points: line(0, 100, 50) });
    const pieces = eraseInkArea(a, { x: 50, y: 50 }, 5, nextId)!;
    expect(pieces).toHaveLength(2);
    expect(Math.max(...pieces[0].points.map((p) => p.x))).toBeLessThan(46);
    expect(Math.min(...pieces[1].points.map((p) => p.x))).toBeGreaterThan(54);
  });

  it('por área: longe do traço não muda nada', () => {
    const a = makeInk(0, { points: line(0, 100, 50) });
    expect(eraseInkArea(a, { x: 50, y: 90 }, 5, nextId)).toBeNull();
  });

  it('por área: corta rente ao círculo, com os pontos juntos ou longe', () => {
    for (const n of [101, 34, 9, 2]) {
      const a = makeInk(0, { points: line(0, 100, 50, n) });
      const [left, right] = eraseInkArea(a, { x: 50.3, y: 50 }, 9, nextId)!;
      const reach = 9 + a.width / 2;
      expect(left.points.at(-1)!.x).toBeCloseTo(50.3 - reach, 2);
      expect(right.points[0].x).toBeCloseTo(50.3 + reach, 2);
    }
  });

  it('por área: parada no mesmo lugar, não corta de novo', () => {
    const a = makeInk(0, { points: line(0, 100, 50, 7) });
    for (const piece of eraseInkArea(a, { x: 50, y: 50 }, 9, nextId)!) expect(eraseInkArea(piece, { x: 50, y: 50 }, 9, nextId)).toBeNull();
  });

  it('por área: não deixa farelo entre duas passadas', () => {
    const a = makeInk(0, { points: line(0, 200, 50, 100) });
    const once = eraseInkArea(a, { x: 80, y: 50 }, 9, nextId)!;
    const twice = once.flatMap((p) => eraseInkArea(p, { x: 102, y: 50 }, 9, nextId) ?? [p]);
    expect(twice).toHaveLength(2);
  });
});

/** Liga os vértices com pontos a cada ~1,5 px, com um tremido pequeno de mão. */
const trace = (corners: [number, number][], step = 1.5): Pt[] => {
  const out: Pt[] = [];
  for (let i = 1; i < corners.length; i++) {
    const [x0, y0] = corners[i - 1];
    const [x1, y1] = corners[i];
    const n = Math.max(2, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) {
      const j = Math.sin(out.length * 1.7) * 0.3;
      out.push({ x: x0 + ((x1 - x0) * k) / n + j, y: y0 + ((y1 - y0) * k) / n - j });
    }
  }
  return out;
};
/** Letra de pernas (m, n, u, w e emendas) num traço só. */
const legs = (count: number, gap: number, h: number, slant = 0): Pt[] =>
  trace(Array.from({ length: count + 1 }, (_, i) => [i * gap + (i % 2 ? 0 : slant), i % 2 ? 0 : h] as [number, number]));
/** "m" de imprensa: desce a perna, volta por cima dela e faz o arco. */
const printM = (w: number, h: number, letters = 1): Pt[] => {
  const c: [number, number][] = [];
  for (let l = 0; l < letters; l++) {
    const x = l * w * 1.2;
    c.push([x, h], [x, 0], [x, h * 0.8], [x + w * 0.25, h], [x + w * 0.5, h * 0.8], [x + w * 0.5, 0], [x + w * 0.5, h * 0.8], [x + w * 0.75, h], [x + w, h * 0.8], [x + w, 0]);
  }
  return trace(c);
};
/** Rabisco: passadas de comprimento len, espalhadas em spread, na direção angle. */
const scrub = (passes: number, len: number, spread: number, angle = 0, cx = 0, cy = 0): Pt[] =>
  trace(
    Array.from({ length: passes + 1 }, (_, i) => {
      const u = (i % 2 ? 0.5 : -0.5) * len * (1 - (i % 3) * 0.08);
      const v = (i / passes - 0.5) * spread;
      return [cx + u * Math.cos(angle) - v * Math.sin(angle), cy + u * Math.sin(angle) + v * Math.cos(angle)] as [number, number];
    }),
    3,
  );

describe('apagar riscando', () => {
  const writing: Record<string, Pt[]> = {
    'm 12x14': printM(12, 14),
    'm 14x14': printM(14, 14),
    'm 16x20': printM(16, 20),
    mm: printM(14, 14, 2),
    mmm: printM(12, 16, 3),
    'm de pernas': legs(5, 2.5, 14),
    n: legs(3, 4, 14),
    w: legs(4, 3, 14),
    'ww estreito': legs(8, 2.5, 20),
    uu: legs(8, 3, 14, 1),
    'mmm cursivo': legs(18, 3, 14, 2),
    'minimum cursivo': legs(30, 3, 14, 2),
    'zigue-zague': legs(14, 8, 24),
    'sombreado leve': scrub(10, 60, 90),
    'sombreado leve em diagonal': scrub(9, 40, 72, 0.8),
    'sublinhado repassado': scrub(4, 120, 3),
    assinatura: Array.from({ length: 160 }, (_, i) => ({ x: i * 0.7 + Math.sin(i / 5) * 9, y: Math.sin(i / 4) * (14 - i / 16) + Math.cos(i / 11) * 6 })),
    'espiral de bolinha cheia': Array.from({ length: 200 }, (_, i) => ({ x: Math.cos(i / 4) * (i / 14), y: Math.sin(i / 4) * (i / 14) })),
  };
  for (const [name, pts] of Object.entries(writing)) {
    it(`${name}: é escrita em qualquer tamanho e zoom`, () => {
      for (const size of [0.6, 1, 1.5, 2.5, 5])
        for (const zoom of [0.5, 1, 2, 6])
          for (const ms of [150, 500, 1500]) expect(isScribble(pts.map((p) => ({ x: (p.x * size) / zoom, y: (p.y * size) / zoom })), ms, zoom), `${size} ${zoom} ${ms}`).toBe(false);
    });
  }

  it('reconhece o rabisco de verdade em qualquer direção e zoom', () => {
    for (const angle of [0, 0.5, 1.2, Math.PI / 2, 2.4])
      for (const zoom of [0.5, 1, 3]) {
        const pts = scrub(9, 60, 18, angle).map((p) => ({ x: p.x / zoom, y: p.y / zoom }));
        expect(isScribble(pts, 900, zoom), `${angle} ${zoom}`).toBe(true);
      }
  });

  it('devagar demais não apaga', () => {
    expect(isScribble(scrub(9, 60, 18), 4000, 1)).toBe(false);
  });

  it('apaga a palavra, o risco e o grifo que cobriu', () => {
    const s = scrub(10, 70, 20);
    const letters = [-25, -8, 9].map((x) => makeInk(0, { points: printM(12, 14).map((p) => ({ x: p.x + x, y: p.y - 7, pressure: 0.5 })) }));
    const mark = { id: nextId(), page: 0, kind: 'highlight' as const, color: '#ffe14d', rects: [[-32, -8, 32, 8] as [number, number, number, number]], createdAt: 0 };
    const stroke = makeInk(0, { points: line(-30, 30, 2) });
    expect(hitByScribble([...letters, mark, stroke], s, 4.6)).toEqual([...letters, mark, stroke].map((a) => a.id));
  });

  it('não apaga o que só encostou, cruzou ou está ao lado', () => {
    const s = scrub(10, 70, 20);
    const longLine = makeInk(0, { points: line(-30, 400, 0) });
    const crossing = makeInk(0, { points: Array.from({ length: 40 }, (_, i) => ({ x: 0, y: i * 4 - 80, pressure: 0.5 })) });
    const neighbour = makeInk(0, { points: printM(12, 14).map((p) => ({ x: p.x + 38, y: p.y - 7, pressure: 0.5 })) });
    const mark = { id: nextId(), page: 0, kind: 'highlight' as const, color: '#ffe14d', rects: [[-32, -8, 400, 8] as [number, number, number, number]], createdAt: 0 };
    expect(hitByScribble([longLine, crossing, neighbour, mark], s, 4.6)).toEqual([]);
  });
});

describe('segurar endireita', () => {
  const shaky = (n: number, len: number, amp: number) => Array.from({ length: n }, (_, i) => ({ x: (len * i) / (n - 1), y: Math.sin(i / 2) * amp }));

  it('risco comprido e tremido é uma reta', () => {
    expect(isNearlyStraight(shaky(60, 200, 3), 40)).toBe(true);
  });

  it('a caneta tremendo parada no fim não atrapalha', () => {
    const rest = Array.from({ length: 20 }, (_, i) => ({ x: 200 + (i % 2), y: i % 3 }));
    expect(isNearlyStraight([...shaky(60, 200, 2), ...rest], 40)).toBe(true);
  });

  it('letra, arco e risco curto não são', () => {
    expect(isNearlyStraight(shaky(20, 15, 0), 40)).toBe(false);
    expect(isNearlyStraight(shaky(60, 100, 15), 40)).toBe(false);
    const arc = Array.from({ length: 40 }, (_, i) => ({ x: 60 * Math.cos((i / 39) * Math.PI), y: 60 * Math.sin((i / 39) * Math.PI) }));
    expect(isNearlyStraight(arc, 40)).toBe(false);
  });

  it('encaixa na horizontal e na vertical até 4 graus', () => {
    expect(snapLine({ x: 0, y: 0 }, { x: 100, y: 6 })).toEqual({ x: 100, y: 0 });
    expect(snapLine({ x: 0, y: 0 }, { x: -5, y: 100 })).toEqual({ x: 0, y: 100 });
    expect(snapLine({ x: 0, y: 0 }, { x: 100, y: 12 })).toEqual({ x: 100, y: 12 });
  });
});
