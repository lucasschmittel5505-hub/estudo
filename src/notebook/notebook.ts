/**
 * Cadernos: PDFs comuns, com uma capa e folhas A4, que o app sabe continuar.
 *
 * O papel fica anotado nas informações do PDF, e cada folha acrescentada leva um id: pedir
 * a mesma folha duas vezes (um envio repetido, por exemplo) não cria outra.
 */
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, type PDFPage } from 'pdf-lib';

import { hexToRgb } from '../annotations/model';
import { SPRIG } from '../library/sprig';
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

/** Caderno novo: a capa e a primeira folha. */
export async function createNotebook(color: string, paper: Paper): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setCreator('Acanto');
  info(doc).set(PAPER, PDFString.of(paper));

  const cover = doc.addPage([PAGE.width, PAGE.height]);
  const [r, g, b] = hexToRgb(color);
  const rgb = (k: number, white = 0) => [r, g, b].map((c) => n(c * k + white)).join(' ');
  // O raminho entra pela borda direita; no PDF, o eixo vertical é de baixo para cima.
  const s = 5.4;
  draw(
    cover,
    [
      `${rgb(1)} rg 0 0 ${n(PAGE.width)} ${n(PAGE.height)} re f`,
      `${rgb(0.75)} rg 0 0 44 ${n(PAGE.height)} re f`,
      `q ${rgb(0.75, 0.25)} rg ${s} 0 0 ${-s} ${n(PAGE.width - 118.6 * s)} ${n(84 * s + 24)} cm`,
      svgToPdf(SPRIG),
      'f Q',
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
