import { PDFArray, PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { makePdf, makeStroke } from '../test/fixtures';
import { embedStrokes, readAppAnnotationIds, strokeToPath } from './pdfWriter';

async function annotsOf(bytes: Uint8Array, page: number): Promise<PDFDict[]> {
  const doc = await PDFDocument.load(bytes);
  const arr = doc.getPage(page).node.Annots();
  if (!(arr instanceof PDFArray)) return [];
  return Array.from({ length: arr.size() }, (_, i) => arr.lookup(i, PDFDict));
}

describe('embedStrokes', () => {
  it('grava cada traço como anotação Ink editável na página certa', async () => {
    const a = makeStroke(0);
    const b = makeStroke(1, { color: '#ff0000' });
    const out = await embedStrokes(await makePdf(2), [a, b]);

    const p0 = await annotsOf(out, 0);
    const p1 = await annotsOf(out, 1);
    expect(p0).toHaveLength(1);
    expect(p1).toHaveLength(1);
    expect(p0[0].get(PDFName.of('Subtype'))).toBe(PDFName.of('Ink'));
    expect(p0[0].get(PDFName.of('AP'))).toBeInstanceOf(PDFDict);
    expect(await readAppAnnotationIds(out)).toEqual([[a.id], [b.id]]);
  });

  it('mantém as anotações que já existiam no PDF', async () => {
    const first = await embedStrokes(await makePdf(1), [makeStroke(0)]);
    const second = await embedStrokes(first, [makeStroke(0)]);
    expect(await annotsOf(second, 0)).toHaveLength(2);
  });

  it('ignora traços de páginas que não existem', async () => {
    const out = await embedStrokes(await makePdf(1), [makeStroke(5)]);
    expect(await readAppAnnotationIds(out)).toEqual([[]]);
  });
});

describe('strokeToPath', () => {
  it('desenha um ponto isolado como um pingo visível', () => {
    const path = strokeToPath(makeStroke(0, { points: [{ x: 10, y: 10, pressure: 0.5 }] }));
    expect(path).toContain('10 10 m');
    expect(path.trim().endsWith('S')).toBe(true);
  });
});
