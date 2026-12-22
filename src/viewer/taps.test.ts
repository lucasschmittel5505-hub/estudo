import { describe, expect, it } from 'vitest';

import { TapWatch, type Contact } from './taps';

const at = (id: number, x: number, r = 10): Contact => ({ id, x, y: 100, r });
const LONG_AGO = 1e6;

/** Contatos que descem em `downs` (ms) e saem todos em `up`. */
function tap(contacts: Contact[], { downs = contacts.map(() => 0), up = 100, sinceWriting = LONG_AGO, still = true } = {}) {
  const w = new TapWatch();
  contacts.forEach((_, i) => w.begin(downs[i], contacts.slice(0, i + 1), 1, sinceWriting + downs[i], still));
  return w.end(up, 0)?.count ?? 0;
}

describe('toques com um, dois e três dedos', () => {
  it('de propósito valem', () => {
    expect(tap([at(1, 10)])).toBe(1);
    expect(tap([at(1, 10), at(2, 80)], { downs: [0, 40], sinceWriting: 1100 })).toBe(2);
    expect(tap([at(1, 10), at(2, 80), at(3, 150)], { downs: [0, 20, 60] })).toBe(3);
  });

  it('a mão logo depois de escrever não desfaz nem muda a tela', () => {
    for (const ms of [0, 60, 300, 700, 990]) expect(tap([at(1, 10, 25), at(2, 80, 20)], { sinceWriting: ms })).toBe(0);
    for (const ms of [60, 700, 1900]) expect(tap([at(1, 10)], { sinceWriting: ms })).toBe(0);
    expect(tap([at(1, 10)], { sinceWriting: 2100 })).toBe(1);
  });

  it('contato grande nunca vale', () => {
    expect(tap([at(1, 10, 40)])).toBe(0);
    expect(tap([at(1, 10, 40), at(2, 80)])).toBe(0);
  });

  it('dedos que não descem juntos, demoram ou andam não valem', () => {
    expect(tap([at(1, 10), at(2, 80)], { downs: [0, 200], up: 260 })).toBe(0);
    expect(tap([at(1, 10), at(2, 80)], { up: 500 })).toBe(0);
    const w = new TapWatch();
    w.begin(0, [at(1, 10), at(2, 80)], 2, LONG_AGO, true);
    w.move([at(1, 30), at(2, 80)]);
    expect(w.end(100, 0)).toBeNull();
  });

  it('palma apoiada durante a escrita: outro contato da mão não vira toque', () => {
    const w = new TapWatch();
    w.begin(0, [at(1, 10)], 1, LONG_AGO, true);
    w.forget(); // a caneta tocou
    w.begin(5000, [at(1, 10), at(2, 80)], 1, 3000, true);
    expect(w.end(5080, 1)).toBeNull();
    expect(w.end(5090, 0)).toBeNull();
    w.begin(9000, [at(3, 10)], 1, LONG_AGO, true);
    expect(w.end(9080, 0)?.count).toBe(1);
  });

  it('o dedo que só parou a rolagem não muda a tela', () => {
    expect(tap([at(1, 10)], { still: false })).toBe(0);
  });
});
