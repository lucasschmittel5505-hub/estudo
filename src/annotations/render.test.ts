import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { eraseInkArea } from './geometry';
import type { Bounds, InkAnnotation, InkPoint } from './model';
import { applyChanges, extractAnnotations } from './pdfAnnotations';
import { highlightPaths, INK_VERSION, penDiameter, penGroups, PenShape, RENDER_VERSION, shapeGroups, type PenGroup } from './render';

const wave = (n: number, step: number): InkPoint[] =>
  Array.from({ length: n }, (_, i) => ({ x: i * step, y: Math.sin(i / 3) * 9, pressure: 0.3 + 0.2 * Math.sin(i / 7) }));
const stroke = (points: InkPoint[], rv?: number): InkAnnotation => ({ id: 'a', page: 0, kind: 'ink', tool: 'pen', color: '#000000', width: 1.3, points, createdAt: 0, rv });

describe('traço com pontas afinadas', () => {
  it('o que se vê durante a escrita é exatamente o traço final', () => {
    for (const width of [0.5, 1.3, 2.2, 8])
      for (const step of [0.4, 2, 11]) {
        const pts = wave(90, step);
        const shape = new PenShape(width);
        const live: PenGroup[] = [];
        pts.forEach((p, i) => {
          shape.add(p);
          live.push(...shape.settled());
          if (i % 10 === 0) shape.rest([{ x: p.x + 3, y: p.y, pressure: 0.4 }]); // a previsão não deixa marca
          expect([...live, ...shape.rest()]).toEqual(shapeGroups(pts.slice(0, i + 1), width));
        });
      }
  });

  it('afina só nas pontas de traços compridos', () => {
    const flat = (len: number) => Array.from({ length: 40 }, (_, i) => ({ x: (len * i) / 39, y: 0, pressure: 0.3 }));
    const widths = (len: number) => shapeGroups(flat(len), 1.3).map((g) => g.width);
    const long = widths(100);
    const body = Math.max(...long);
    expect(long[0]).toBeLessThan(body * 0.8);
    expect(long[0]).toBeGreaterThan(body * 0.55);
    expect(long[long.length - 1]).toBeLessThan(body * 0.8);
    expect(new Set(widths(8))).toEqual(new Set([body]));
    expect(shapeGroups([{ x: 5, y: 5, pressure: 0.3 }], 1.3)).toMatchObject([{ width: body }]);
  });

  it('na pressão normal a espessura é a de antes', () => {
    const [g] = shapeGroups([{ x: 0, y: 0, pressure: 0.3 }], 1.3);
    expect(g.width).toBeCloseTo(penDiameter(1.3, 0.3), 5);
  });

  it('traços antigos não mudam', () => {
    const pts = wave(30, 3);
    expect(penGroups(stroke(pts, RENDER_VERSION))).toEqual(penGroups(stroke(pts)));
    expect(penGroups(stroke(pts, INK_VERSION))).not.toEqual(penGroups(stroke(pts)));
  });
});

describe('cantos do grifo', () => {
  const area = (p: { x: number; y: number }[]) => p.reduce((s, a, i) => s + (a.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * a.y) / 2, 0);

  it('arredonda de leve sem sair da faixa', () => {
    const r: Bounds = [10, 10, 110, 26];
    const [p] = highlightPaths([r]);
    expect(p.length).toBeGreaterThan(4);
    for (const q of p) expect(q.x >= 9.999 && q.x <= 110.001 && q.y >= 9.999 && q.y <= 26.001).toBe(true);
    expect(area(p)).toBeGreaterThan(1600 * 0.99);
  });

  it('entre faixas encostadas o canto fica reto, e todas giram no mesmo sentido', () => {
    const paths = highlightPaths([[0, 10, 100, 20], [0, 0, 50, 10]]);
    expect(paths[0]).toContainEqual({ x: 0, y: 10 });
    expect(paths[1]).toContainEqual({ x: 0, y: 10 });
    expect(paths[1]).toContainEqual({ x: 50, y: 10 });
    expect(paths[0]).not.toContainEqual({ x: 100, y: 20 });
    for (const p of paths) expect(area(p)).toBeGreaterThan(0);
  });
});

describe('borracha por área não muda o que sobra', () => {
  let n = 0;
  const id = () => `p${n++}`;
  const a = stroke(wave(80, 1.7), INK_VERSION);
  /** Pontos ao longo do desenho, com a espessura em cada um. */
  const along = (s: InkAnnotation) =>
    penGroups(s).flatMap((g) => {
      let from = g.start;
      return g.segs.flatMap(([c, e]) => {
        const at = (t: number) => ({
          x: (1 - t) ** 2 * from.x + 2 * t * (1 - t) * c.x + t * t * e.x,
          y: (1 - t) ** 2 * from.y + 2 * t * (1 - t) * c.y + t * t * e.y,
          width: g.width,
        });
        const out = [0.1, 0.3, 0.5, 0.7, 0.9].map(at);
        from = e;
        return out;
      });
    });
  /** O pedaço passa por onde o original passava, com a mesma espessura (um degrau de folga). */
  const expectSame = (piece: InkAnnotation, of: InkAnnotation) => {
    const was = along(of);
    for (const q of along(piece)) {
      const near = was.filter((w) => Math.hypot(w.x - q.x, w.y - q.y) < 0.8);
      expect(near.length).toBeGreaterThan(0);
      expect(Math.min(...near.map((w) => Math.abs(w.width - q.width)))).toBeLessThan(0.066 + 1e-6);
    }
  };
  const ends = (s: InkAnnotation) => {
    const g = penGroups(s);
    return [g[0].width, g[g.length - 1].width];
  };
  const mid = a.points[40];

  it('corte no meio: a ponta nova fica cheia, as originais seguem afinadas', () => {
    const [l, r] = eraseInkArea(a, mid, 4, id)!;
    expectSame(l, a);
    expectSame(r, a);
    expect(ends(l)[0]).toBeCloseTo(ends(a)[0]);
    expect(ends(r)[1]).toBeCloseTo(ends(a)[1]);
    // Sem a marca do corte, a ponta nova sairia afinada.
    expect(ends(l)[1]).toBeGreaterThan(ends({ ...l, cut: undefined })[1] * 1.2);
    expect(ends(r)[0]).toBeGreaterThan(ends({ ...r, cut: undefined })[0] * 1.2);
  });

  it('corte na ponta: a do outro lado continua igual', () => {
    const [r, none] = eraseInkArea(a, a.points[0], 3, id)!;
    expect(none).toBeUndefined();
    expectSame(r, a);
    expect(r.cut![1]).toBe(0);
    expect(ends(r)[1]).toBeCloseTo(ends(a)[1]);
  });

  it('dois cortes, inclusive num pedaço curto', () => {
    const [, r] = eraseInkArea(a, mid, 4, id)!;
    const [m, end] = eraseInkArea(r, a.points[52], 3, id)!;
    expectSame(m, a);
    expectSame(end, a);
    expect(Math.min(...m.cut!)).toBeGreaterThan(20);
    expect(ends(end)[1]).toBeCloseTo(ends(a)[1]);
  });

  it('sobrevive a gravar e abrir o PDF, e a um novo corte depois', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([300, 300]);
    const [l, r] = eraseInkArea(a, mid, 4, id)!;
    const { bytes } = await applyChanges(await doc.save(), [l, r], []);
    const back = (await extractAnnotations(bytes)).map((e) => ('annotation' in e ? e.annotation : e) as InkAnnotation);
    expect(back).toHaveLength(2);
    for (const b of back) {
      expect(b.cut).toHaveLength(2);
      expectSame(b, a);
      for (const p of eraseInkArea(b, b.points[15], 2, id)!) expectSame(p, a);
    }
  });

  it('traço antigo cortado não ganha marca nem muda de espessura', () => {
    const old = stroke(wave(80, 1.7), RENDER_VERSION);
    for (const p of eraseInkArea(old, mid, 4, id)!) {
      expect(p.cut).toBeUndefined();
      expectSame(p, old);
    }
  });
});
