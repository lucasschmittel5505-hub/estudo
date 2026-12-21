import { describe, expect, it } from 'vitest';

import { makeInk, nextId } from '../test/fixtures';
import {
  eraseInkArea,
  hitByScribble,
  hitTest,
  isScribble,
  recognizeShape,
  selectWithLasso,
  snapHighlight,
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
});

describe('laço', () => {
  it('seleciona o que está dentro do contorno', () => {
    const inside = makeInk(0, { points: line(10, 40, 20) });
    const outside = makeInk(0, { points: line(200, 240, 20) });
    const lasso: Pt[] = [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
      { x: 60, y: 40 },
      { x: 0, y: 40 },
    ];
    expect(selectWithLasso([inside, outside], lasso)).toEqual([inside.id]);
  });
});

describe('apagar riscando', () => {
  const zigzag = (n = 14): Pt[] => Array.from({ length: n * 4 }, (_, i) => ({ x: (i % 8 < 4 ? i % 4 : 4 - (i % 4)) * 10, y: 50 + i * 0.3 }));

  it('reconhece um rabisco rápido de vai e vem', () => {
    expect(isScribble(zigzag(), 600)).toBe(true);
  });

  it('escrita normal não é rabisco', () => {
    expect(isScribble(line(0, 200, 50), 600)).toBe(false);
  });

  it('rabisco lento demais não apaga', () => {
    expect(isScribble(zigzag(), 4000)).toBe(false);
  });

  it('acerta os traços que estão debaixo do rabisco', () => {
    const under = makeInk(0, { points: line(0, 40, 52) });
    const away = makeInk(0, { points: line(0, 40, 200) });
    expect(hitByScribble([under, away], zigzag(), 2)).toEqual([under.id]);
  });
});

describe('segurar para virar forma', () => {
  it('traço aberto vira linha reta', () => {
    const r = recognizeShape([{ x: 0, y: 0 }, { x: 30, y: 5 }, { x: 60, y: -3 }, { x: 100, y: 2 }]);
    expect(r).toEqual({ shape: 'line', points: [{ x: 0, y: 0 }, { x: 100, y: 2 }] });
  });

  it('quadrado à mão vira retângulo', () => {
    const square: Pt[] = [
      ...line(0, 100, 0),
      ...line(0, 100, 0).map((p) => ({ x: 100, y: p.x })),
      ...line(100, 0, 100),
      ...line(100, 0, 0).map((p) => ({ x: 0, y: p.x })),
    ];
    expect(recognizeShape(square)?.shape).toBe('rect');
  });

  it('círculo à mão vira elipse', () => {
    const circle = Array.from({ length: 60 }, (_, i) => ({ x: 50 * Math.cos((i / 59) * Math.PI * 2), y: 50 * Math.sin((i / 59) * Math.PI * 2) }));
    expect(recognizeShape(circle)?.shape).toBe('ellipse');
  });

  it('triângulo à mão vira triângulo', () => {
    const tri: Pt[] = [
      ...line(0, 100, 0),
      ...Array.from({ length: 20 }, (_, i) => ({ x: 100 - i * 2.5, y: i * 4.3 })),
      ...Array.from({ length: 20 }, (_, i) => ({ x: 50 - i * 2.5, y: 86 - i * 4.3 })),
    ];
    expect(recognizeShape(tri)?.shape).toBe('triangle');
  });
});

describe('marca-texto que gruda no texto', () => {
  const lines = [
    { x0: 50, x1: 400, y0: 700, y1: 712 },
    { x0: 50, x1: 300, y0: 684, y1: 696 },
  ];

  it('traço torto sobre a linha vira faixa reta na altura da linha', () => {
    const stroke = [{ x: 80, y: 703 }, { x: 150, y: 708 }, { x: 220, y: 705 }];
    const snapped = snapHighlight(stroke, lines)!;
    expect(snapped.points[0].y).toBe(706);
    expect(snapped.points[1].y).toBe(706);
    expect(snapped.width).toBeCloseTo(13.2);
  });

  it('não passa do fim do texto', () => {
    const snapped = snapHighlight([{ x: 200, y: 690 }, { x: 500, y: 690 }], lines)!;
    expect(snapped.points[1].x).toBe(300);
  });

  it('longe de qualquer texto, fica como foi desenhado', () => {
    expect(snapHighlight([{ x: 80, y: 500 }, { x: 200, y: 500 }], lines)).toBeNull();
  });
});
