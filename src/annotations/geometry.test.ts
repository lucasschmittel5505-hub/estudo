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
