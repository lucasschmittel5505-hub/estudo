/**
 * Cadernos: PDFs comuns, com uma capa e folhas A4, que o app sabe continuar.
 *
 * O papel fica anotado nas informações do PDF, e cada folha acrescentada leva um id: pedir
 * a mesma folha duas vezes (um envio repetido, por exemplo) não cria outra.
 */
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, type PDFPage } from 'pdf-lib';

import { hexToRgb } from '../annotations/model';
import { SPRIG } from '../library/sprig';
import { BANDS, COVER, COVER_SPRIG, LABEL, LABEL_PAPER, SPINE } from './cover';
import { asPaper, PAGE, PAPER_KEY, paperMarks, type Paper } from './paper';

const PAPER = PDFName.of(PAPER_KEY);
const SHEET = PDFName.of('AcantoFolha');

const textOf = (value: unknown) => (value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : null);
const n = (v: number) => (Math.round(v * 100) / 100).toString();

function info(doc: PDFDocument): PDFDict {
  const { trailerInfo } = doc.context;
  const found = doc.context.lookup(trailerInfo.Info);
  if (found instanceof PDFDict) return found;
  const made = doc.context.obj({});
  trailerInfo.Info = doc.context.register(made);
  return made;
}

const paperOf = (doc: PDFDocument) => asPaper(textOf(info(doc).lookup(PAPER)));

function draw(page: PDFPage, content: string) {
  page.node.set(PDFName.of('Contents'), page.doc.context.register(page.doc.context.flateStream(content)));
}

function addSheet(doc: PDFDocument, paper: Paper, id: string) {
  const page = doc.addPage([PAGE.width, PAGE.height]);
  page.node.set(SHEET, PDFString.of(id));
  const { lines, dots } = paperMarks(paper);
  const ops = ['q 0.6 w 0.83 0.87 0.90 RG', ...lines.map(([x0, y0, x1, y1]) => `${n(x0)} ${n(y0)} m ${n(x1)} ${n(y1)} l`)];
  if (lines.length) ops.push('S');
  // Ponto: risco de tamanho zero com a ponta redonda.
  if (dots.length) ops.push('1.5 w 1 J 0.68 0.73 0.78 RG', ...dots.map(([x, y]) => `${n(x)} ${n(y)} m ${n(x)} ${n(y)} l`), 'S');
  draw(page, [...ops, 'Q'].join('\n'));
}

/** Acrescenta no fim as folhas que ainda não estão no PDF. Só em cadernos. */
export function addSheets(doc: PDFDocument, ids: string[]): void {
  const paper = ids.length ? paperOf(doc) : null;
  if (!paper) return;
  const there = new Set(doc.getPages().map((p) => textOf(p.node.lookup(SHEET))));
  for (const id of ids) if (!there.has(id)) addSheet(doc, paper, id);
}

/** Caderno novo: a capa e a primeira folha. title: a etiqueta escrita, em PNG (sem ela, sai em branco). */
export async function createNotebook(color: string, paper: Paper, title: Uint8Array | null = null): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setCreator('Acanto');
  info(doc).set(PAPER, PDFString.of(paper));

  const cover = doc.addPage([PAGE.width, PAGE.height]);
  const label = title && (await doc.embedPng(title));
  if (label) cover.node.setXObject(PDFName.of('Etiqueta'), label.ref);
  const cloth = hexToRgb(color);
  const paperRgb = hexToRgb(LABEL_PAPER);
  /** O pano misturado com preto (to = 0) ou com a cor da etiqueta. */
  const mix = (k: number, to: ArrayLike<number> | 0) => cloth.map((c, i) => n(c * (1 - k) + (to ? to[i] * k : 0))).join(' ');
  const { x, y, w, h, rule } = LABEL;
  draw(
    cover,
    [
      // Medidas de cover.ts, com o eixo vertical de cima para baixo, como na tela.
      `q ${PAGE.width / COVER.width} 0 0 ${-PAGE.height / COVER.height} 0 ${n(PAGE.height)} cm`,
      `${mix(0, 0)} rg 0 0 ${COVER.width} ${COVER.height} re f`,
      `${mix(0.25, 0)} rg 0 0 ${SPINE} ${COVER.height} re f`,
      `${mix(0.3, paperRgb)} RG 0.5 w`,
      ...BANDS.flatMap((b) => [b, b + 3]).map((b) => `0 ${b} m ${SPINE} ${b} l`),
      'S',
      `q ${mix(0.2, paperRgb)} rg ${COVER_SPRIG.scale} 0 0 ${COVER_SPRIG.scale} ${COVER_SPRIG.x} ${COVER_SPRIG.y} cm`,
      svgToPdf(SPRIG),
      'f Q',
      `${paperRgb.map(n).join(' ')} rg ${x} ${y} ${w} ${h} re f`,
      ...(label ? [`q ${w} 0 0 ${-h} ${x} ${y + h} cm /Etiqueta Do Q`] : []),
      `${mix(0, 0)} RG 0.5 w ${x + rule} ${y + rule} ${w - 2 * rule} ${h - 2 * rule} re S`,
      'Q',
    ].join('\n'),
  );
  addSheet(doc, paper, 'primeira');
  return doc.save();
}

/** O raminho só tem retas (M, L e Z). */
const svgToPdf = (d: string) =>
  d.replace(/([MLZ])\s*(-?[\d.]+)?[\s,]*(-?[\d.]+)?/gi, (_, op: string, x?: string, y?: string) => (op.toUpperCase() === 'Z' ? 'h\n' : `${x} ${y} ${op.toLowerCase()}\n`));

/** Um PDF só com esta página, com as anotações dela. */
export async function singlePage(bytes: Uint8Array, index: number): Promise<Uint8Array> {
  const from = await PDFDocument.load(bytes, { updateMetadata: false });
  const doc = await PDFDocument.create();
  const [page] = await doc.copyPages(from, [index]);
  doc.addPage(page);
  return doc.save();
}
