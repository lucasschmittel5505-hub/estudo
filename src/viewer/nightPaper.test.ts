import { describe, expect, it } from 'vitest';

import { chooseLook, NIGHT_PAPER, nightInk, nightMark, type Sample } from './nightPaper';

const W = 40;
const H = 50;
type Rgb = [number, number, number];
/** Página de uma cor só, com blocos pintados por cima (em partes da página). */
function sample(base: Rgb, blocks: { at: [number, number, number, number]; color: Rgb }[] = []): Sample {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const hit = blocks.filter(({ at: [x0, y0, x1, y1] }) => x >= x0 * W && x < x1 * W && y >= y0 * H && y < y1 * H).pop();
      data.set([...(hit?.color ?? base), 255], (y * W + x) * 4);
    }
  return { data, width: W, height: H };
}
const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });
const WHITE: Rgb = [255, 255, 255];

describe('papel noturno: o que fica como é', () => {
  it('página de texto: escurece inteira', () => {
    expect(chooseLook(sample(WHITE), [])).toEqual({ keep: [] });
  });

  it('página que já é escura não muda', () => {
    expect(chooseLook(sample([20, 30, 60]), [])).toBeNull();
  });

  it('capa colorida de caderno, com a etiqueta clara, não muda', () => {
    for (const cloth of [[151, 121, 31], [79, 127, 69], [181, 100, 47]] as Rgb[]) expect(chooseLook(sample(cloth, [{ at: [0.23, 0.13, 0.85, 0.4], color: [246, 239, 220] }]), [])).toBeNull();
  });

  it('radiografia no meio do texto fica como é', () => {
    const at: [number, number, number, number] = [0.2, 0.2, 0.7, 0.6];
    expect(chooseLook(sample(WHITE, [{ at, color: [30, 30, 30] }]), [box(...at)])).toEqual({ keep: [{ ...box(...at), light: false }] });
  });

  it('figura em fundo branco também fica, marcada como clara', () => {
    const at: [number, number, number, number] = [0.2, 0.2, 0.7, 0.6];
    expect(chooseLook(sample(WHITE), [box(...at)])).toEqual({ keep: [{ ...box(...at), light: true }] });
  });

  it('folha escaneada, inteira ou em tiras, é papel', () => {
    expect(chooseLook(sample([246, 243, 232]), [box(0, 0, 1, 1)])).toEqual({ keep: [] });
    expect(chooseLook(sample([246, 243, 232]), [box(0, 0, 1, 0.33), box(0, 0.33, 1, 0.66), box(0, 0.66, 1, 1)])).toEqual({ keep: [] });
  });

  it('foto por cima de uma folha escaneada continua foto', () => {
    const at: [number, number, number, number] = [0.1, 0.5, 0.6, 0.9];
    expect(chooseLook(sample(WHITE, [{ at, color: [150, 90, 80] }]), [box(0, 0, 1, 1), box(...at)])).toEqual({ keep: [{ ...box(...at), light: false }] });
  });

  it('lâmina de histologia na página toda (clara, mas rosada) não vira negativo', () => {
    expect(chooseLook(sample([236, 190, 214]), [box(0, 0, 1, 1)])?.keep).toHaveLength(1);
  });
});

describe('papel noturno: cores', () => {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };

  it('toda cor de caneta se lê no papel escuro', () => {
    for (const c of ['#000000', '#5f6368', '#1b5fd6', '#0b8a9c', '#1e8e3e', '#e0291f', '#f2700c', '#8b3fd9', '#d6246e', '#7a4a1f']) expect(contrast(nightInk(c), NIGHT_PAPER), c).toBeGreaterThan(4);
    expect(contrast(nightInk('#000000'), NIGHT_PAPER)).toBeGreaterThan(9);
    // O branco, que serve para cobrir, some no papel.
    expect(contrast(nightInk('#ffffff'), NIGHT_PAPER)).toBeLessThan(1.1);
  });

  it('a letra se lê por cima de todo grifo, e o grifo se distingue do papel', () => {
    const text = nightInk('#000000');
    for (const c of ['#ffe14d', '#8ff08f', '#8fd0ff', '#ff9fd2', '#ffb35c', '#c9a6ff']) {
      expect(contrast(text, nightMark(c)), c).toBeGreaterThan(4.5);
      expect(contrast(nightMark(c), NIGHT_PAPER), c).toBeGreaterThan(1.35);
    }
  });
});
