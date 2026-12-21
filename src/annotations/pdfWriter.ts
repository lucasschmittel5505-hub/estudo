/**
 * Grava traços dentro do PDF como anotações padrão do tipo "Ink" (tinta).
 *
 * Cada anotação leva uma aparência própria (/AP), para aparecer igual em qualquer
 * leitor (PDF Expert, GoodNotes, Arquivos), e continua editável/apagável neles.
 * O campo /NM começa com APP_ANNOTATION_PREFIX, para o app reconhecer as suas.
 */
import { PDFArray, PDFDocument, PDFName, PDFString } from 'pdf-lib';

import { APP_ANNOTATION_PREFIX } from '../config';
import { hexToRgb, strokeBounds, type Stroke } from './model';

export class ProtectedPdfError extends Error {
  constructor() {
    super('Este PDF é protegido por senha e não pode receber anotações.');
    this.name = 'ProtectedPdfError';
  }
}

const fmt = (n: number) => (Math.round(n * 100) / 100).toString();

/** Desenho do traço em linguagem de página PDF, com curvas suaves entre os pontos. */
export function strokeToPath(stroke: Stroke): string {
  const [r, g, b] = hexToRgb(stroke.color);
  const pts = stroke.points;
  const ops = [`${fmt(r)} ${fmt(g)} ${fmt(b)} RG`, `${fmt(stroke.width)} w`, '1 J', '1 j'];
  if (pts.length === 1) {
    ops.push(`${fmt(pts[0].x)} ${fmt(pts[0].y)} m`, `${fmt(pts[0].x + 0.01)} ${fmt(pts[0].y)} l`);
  } else {
    ops.push(`${fmt(pts[0].x)} ${fmt(pts[0].y)} m`);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2;
      const my = (pts[i].y + pts[i + 1].y) / 2;
      // Curva quadrática convertida em cúbica (PDF só tem cúbicas).
      const p0x = i === 1 ? pts[0].x : (pts[i - 1].x + pts[i].x) / 2;
      const p0y = i === 1 ? pts[0].y : (pts[i - 1].y + pts[i].y) / 2;
      const c1x = p0x + (2 / 3) * (pts[i].x - p0x);
      const c1y = p0y + (2 / 3) * (pts[i].y - p0y);
      const c2x = mx + (2 / 3) * (pts[i].x - mx);
      const c2y = my + (2 / 3) * (pts[i].y - my);
      ops.push(`${fmt(c1x)} ${fmt(c1y)} ${fmt(c2x)} ${fmt(c2y)} ${fmt(mx)} ${fmt(my)} c`);
    }
    const last = pts[pts.length - 1];
    ops.push(`${fmt(last.x)} ${fmt(last.y)} l`);
  }
  ops.push('S');
  return ops.join('\n');
}

export async function embedStrokes(pdfBytes: Uint8Array, strokes: Stroke[]): Promise<Uint8Array> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  } catch (err) {
    if (err instanceof Error && /encrypted/i.test(err.message)) throw new ProtectedPdfError();
    throw err;
  }
  const ctx = doc.context;
  const pages = doc.getPages();

  for (const stroke of strokes) {
    const page = pages[stroke.page];
    if (!page || stroke.points.length === 0) continue;
    const rect = strokeBounds(stroke);
    const [r, g, b] = hexToRgb(stroke.color);

    const appearance = ctx.register(
      ctx.stream(strokeToPath(stroke), {
        Type: 'XObject',
        Subtype: 'Form',
        BBox: rect,
        Resources: {},
      }),
    );
    const inkList = stroke.points.flatMap((p) => [p.x, p.y]);
    const annot = ctx.obj({
      Type: 'Annot',
      Subtype: 'Ink',
      Rect: rect,
      InkList: [inkList],
      C: [r, g, b],
      BS: { Type: 'Border', W: stroke.width, S: 'S' },
      F: 4,
      P: page.ref,
      AP: { N: appearance },
    });
    annot.set(PDFName.of('NM'), PDFString.of(`${APP_ANNOTATION_PREFIX}${stroke.id}`));
    annot.set(PDFName.of('T'), PDFString.of('Estudo'));
    annot.set(PDFName.of('M'), PDFString.fromDate(new Date(stroke.createdAt)));
    page.node.addAnnot(ctx.register(annot));
  }

  return doc.save();
}

/** Lista o /NM das anotações do app numa página (usado nos testes e na etapa 2). */
export async function readAppAnnotationIds(pdfBytes: Uint8Array): Promise<string[][]> {
  const doc = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  return doc.getPages().map((page) => {
    const annots = page.node.Annots();
    if (!(annots instanceof PDFArray)) return [];
    const ids: string[] = [];
    for (let i = 0; i < annots.size(); i++) {
      const dict = annots.lookup(i);
      if (!dict) continue;
      const nm = 'get' in dict ? (dict as { get(n: PDFName): unknown }).get(PDFName.of('NM')) : null;
      if (nm instanceof PDFString && nm.decodeText().startsWith(APP_ANNOTATION_PREFIX)) {
        ids.push(nm.decodeText().slice(APP_ANNOTATION_PREFIX.length));
      }
    }
    return ids;
  });
}
