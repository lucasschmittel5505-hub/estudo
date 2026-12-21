/**
 * Gravação e leitura das anotações do app dentro do PDF.
 *
 * - Cada anotação vira uma anotação padrão do PDF (Ink, FreeText ou Square) com
 *   aparência própria (/AP): aparece igual no PDF Expert, GoodNotes, Arquivos etc.
 * - /NM começa com "estudo:" e /EstudoData guarda a anotação completa em JSON,
 *   para o app reabrir tudo editável, sem perda.
 * - A fita de esconder é gravada com a marca "oculta": os outros apps não a mostram.
 * - Anotações feitas em outros apps nunca são alteradas.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  StandardFonts,
  type PDFFont,
  type PDFObject,
} from 'pdf-lib';

import { APP_ANNOTATION_PREFIX } from '../config';
import { annotationBounds, hexToRgb, type Annotation, type Pt } from './model';
import { renderOps, type PathOp, type TextOp } from './render';

export type WriteMode = 'replace' | 'append';

export type ExtractedAnnotation = {
  annotation: Annotation;
  /** Identificador do objeto no PDF, no formato que o pdf.js usa ("12R"). */
  ref: string | null;
};

export class ProtectedPdfError extends Error {
  constructor() {
    super('Este PDF é protegido por senha e não pode receber anotações.');
    this.name = 'ProtectedPdfError';
  }
}

const DATA_KEY = PDFName.of('EstudoData');
const NM = PDFName.of('NM');
const HIDDEN_FLAG = 2;
const PRINT_FLAG = 4;

const f = (n: number) => (Math.round(n * 100) / 100).toString();

function pathToPdf(points: Pt[], closed: boolean, smooth: boolean): string {
  if (points.length === 0) return '';
  const ops: string[] = [];
  if (points.length === 1) {
    return `${f(points[0].x)} ${f(points[0].y)} m ${f(points[0].x + 0.01)} ${f(points[0].y)} l`;
  }
  if (!smooth || points.length < 3) {
    ops.push(`${f(points[0].x)} ${f(points[0].y)} m`);
    for (const p of points.slice(1)) ops.push(`${f(p.x)} ${f(p.y)} l`);
    if (closed) ops.push('h');
    return ops.join(' ');
  }
  // Curvas quadráticas pelos pontos médios, convertidas em cúbicas (o PDF só tem cúbicas).
  const pts = closed ? [...points, points[0], points[1]] : points;
  const mid = (a: Pt, b: Pt) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  let start = closed ? mid(pts[0], pts[1]) : pts[0];
  ops.push(`${f(start.x)} ${f(start.y)} m`);
  const lastIndex = closed ? pts.length - 1 : pts.length - 1;
  for (let i = 1; i < lastIndex; i++) {
    const ctrl = pts[i];
    const end = closed || i < pts.length - 2 ? mid(pts[i], pts[i + 1]) : pts[i + 1];
    const c1 = { x: start.x + (2 / 3) * (ctrl.x - start.x), y: start.y + (2 / 3) * (ctrl.y - start.y) };
    const c2 = { x: end.x + (2 / 3) * (ctrl.x - end.x), y: end.y + (2 / 3) * (ctrl.y - end.y) };
    ops.push(`${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(end.x)} ${f(end.y)} c`);
    start = end;
  }
  if (closed) ops.push('h');
  return ops.join(' ');
}

/** Troca caracteres que a fonte padrão do PDF não tem (fora do português/latim) por "?". */
function encodable(font: PDFFont, text: string): string {
  const set = new Set(font.getCharacterSet());
  return Array.from(text)
    .map((ch) => (set.has(ch.codePointAt(0)!) ? ch : '?'))
    .join('');
}

type Resources = { gs: Map<string, number>; usesFont: boolean };

function pathOpToPdf(op: PathOp, res: Resources): string {
  const [r, g, b] = hexToRgb(op.color);
  const out = ['q'];
  if (op.opacity < 1 || op.multiply) {
    const key = `${op.opacity}|${op.multiply ? 'm' : 'n'}`;
    if (!res.gs.has(key)) res.gs.set(key, res.gs.size);
    out.push(`/GS${res.gs.get(key)} gs`);
  }
  const path = op.paths.map((p) => pathToPdf(p, op.closed, op.smooth)).join(' ');
  if (op.type === 'fill') {
    out.push(`${f(r)} ${f(g)} ${f(b)} rg`, path, 'f');
  } else {
    const cap = op.cap === 'butt' ? 0 : op.cap === 'square' ? 2 : 1;
    out.push(`${f(r)} ${f(g)} ${f(b)} RG`, `${f(op.width ?? 1)} w`, `${cap} J`, '1 j', path, 'S');
  }
  out.push('Q');
  return out.join('\n');
}

function textOpToPdf(op: TextOp, font: PDFFont, res: Resources): string {
  res.usesFont = true;
  const [r, g, b] = hexToRgb(op.color);
  const out = ['q', 'BT', `/Helv ${f(op.fontSize)} Tf`, `${f(r)} ${f(g)} ${f(b)} rg`];
  for (const line of op.lines) {
    const hex = font.encodeText(encodable(font, line.text)).toString();
    out.push(`1 0 0 1 ${f(line.x)} ${f(line.y)} Tm`, `${hex} Tj`);
  }
  out.push('ET', 'Q');
  return out.join('\n');
}

function getAnnots(page: { node: PDFDict }): PDFArray | null {
  const value = page.node.lookup(PDFName.of('Annots'));
  return value instanceof PDFArray ? value : null;
}

function refString(ref: PDFRef): string {
  return ref.generationNumber === 0 ? `${ref.objectNumber}R` : `${ref.objectNumber}R${ref.generationNumber}`;
}

function appId(dict: PDFDict): string | null {
  const nm = dict.lookup(NM);
  if (nm instanceof PDFString || nm instanceof PDFHexString) {
    const text = nm.decodeText();
    if (text.startsWith(APP_ANNOTATION_PREFIX)) return text.slice(APP_ANNOTATION_PREFIX.length);
  }
  return null;
}

async function loadDoc(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    if (err instanceof Error && /encrypt/i.test(err.message)) throw new ProtectedPdfError();
    throw err;
  }
}

/** Remove os objetos de uma anotação do app (a anotação e sua aparência). */
function deleteAnnotObjects(doc: PDFDocument, ref: PDFObject, dict: PDFDict) {
  const ap = dict.lookup(PDFName.of('AP'));
  if (ap instanceof PDFDict) {
    const n = ap.get(PDFName.of('N'));
    if (n instanceof PDFRef) doc.context.delete(n);
  }
  if (ref instanceof PDFRef) doc.context.delete(ref);
}

/**
 * Grava as anotações do app no PDF.
 * - replace: o conjunto passado substitui todas as anotações do app no arquivo.
 * - append: só acrescenta as que ainda não existem (usado antes de o app terminar
 *   de ler as anotações antigas; nunca apaga nada).
 */
export async function writeAnnotations(
  pdfBytes: Uint8Array,
  annotations: Annotation[],
  mode: WriteMode,
): Promise<Uint8Array> {
  const doc = await loadDoc(pdfBytes);
  const ctx = doc.context;
  const pages = doc.getPages();
  const existing = new Set<string>();

  for (const page of pages) {
    const annots = getAnnots(page);
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const raw = annots.get(i);
      const dict = annots.lookup(i);
      if (!(dict instanceof PDFDict)) continue;
      const id = appId(dict);
      if (!id) continue;
      if (mode === 'replace') {
        annots.remove(i);
        deleteAnnotObjects(doc, raw, dict);
      } else {
        existing.add(id);
      }
    }
  }

  let font: PDFFont | null = null;
  const needsFont = annotations.some((a) => a.kind === 'text');
  if (needsFont) font = await doc.embedFont(StandardFonts.Helvetica);

  for (const a of annotations) {
    const page = pages[a.page];
    if (!page || existing.has(a.id)) continue;
    const rect = annotationBounds(a);
    const res: Resources = { gs: new Map(), usesFont: false };
    const content = renderOps(a)
      .map((op) => (op.type === 'text' ? textOpToPdf(op, font!, res) : pathOpToPdf(op, res)))
      .join('\n');

    const resources: Record<string, unknown> = {};
    if (res.gs.size) {
      const gs: Record<string, unknown> = {};
      for (const [key, idx] of res.gs) {
        const [op, blend] = key.split('|');
        gs[`GS${idx}`] = {
          Type: 'ExtGState',
          CA: Number(op),
          ca: Number(op),
          BM: blend === 'm' ? 'Multiply' : 'Normal',
        };
      }
      resources.ExtGState = gs;
    }
    if (res.usesFont && font) resources.Font = { Helv: font.ref };

    const appearance = ctx.register(
      ctx.stream(content, { Type: 'XObject', Subtype: 'Form', BBox: rect, Resources: resources as never }),
    );
    const [r, g, b] = hexToRgb(a.color);
    const common: Record<string, unknown> = {
      Type: 'Annot',
      Rect: rect,
      C: [r, g, b],
      F: a.kind === 'tape' ? HIDDEN_FLAG : PRINT_FLAG,
      P: page.ref,
      AP: { N: appearance },
    };

    let dict: PDFDict;
    if (a.kind === 'text') {
      dict = ctx.obj({ ...common, Subtype: 'FreeText', DA: PDFString.of(`/Helv ${f(a.fontSize)} Tf ${f(r)} ${f(g)} ${f(b)} rg`) });
      dict.set(PDFName.of('Contents'), PDFHexString.fromText(a.lines.join('\n')));
    } else if (a.kind === 'tape') {
      dict = ctx.obj({ ...common, Subtype: 'Square', IC: [r, g, b], BS: { W: 0 } });
    } else {
      const inkList =
        a.kind === 'ink' ? [a.points.flatMap((p) => [p.x, p.y])] : [a.points.flatMap((p) => [p.x, p.y])];
      dict = ctx.obj({ ...common, Subtype: 'Ink', InkList: inkList, BS: { Type: 'Border', W: a.width, S: 'S' } });
      if (a.kind === 'ink' && a.tool === 'highlighter') dict.set(PDFName.of('CA'), PDFNumber.of(0.38));
    }
    dict.set(NM, PDFString.of(`${APP_ANNOTATION_PREFIX}${a.id}`));
    dict.set(PDFName.of('T'), PDFString.of('Estudo'));
    dict.set(PDFName.of('M'), PDFString.fromDate(new Date(a.createdAt)));
    dict.set(DATA_KEY, PDFHexString.fromText(JSON.stringify(a)));
    page.node.addAnnot(ctx.register(dict));
  }

  return doc.save();
}

/** Lê as anotações do app gravadas no PDF (inclusive as da primeira versão do app). */
export async function extractAnnotations(pdfBytes: Uint8Array): Promise<ExtractedAnnotation[]> {
  const doc = await loadDoc(pdfBytes);
  const out: ExtractedAnnotation[] = [];
  doc.getPages().forEach((page, pageIndex) => {
    const annots = getAnnots(page);
    if (!annots) return;
    for (let i = 0; i < annots.size(); i++) {
      const raw = annots.get(i);
      const dict = annots.lookup(i);
      if (!(dict instanceof PDFDict)) continue;
      const id = appId(dict);
      if (!id) continue;
      const ref = raw instanceof PDFRef ? refString(raw) : null;
      const data = dict.lookup(DATA_KEY);
      if (data instanceof PDFHexString || data instanceof PDFString) {
        try {
          const annotation = JSON.parse(data.decodeText()) as Annotation;
          out.push({ annotation: { ...annotation, id, page: pageIndex }, ref });
          continue;
        } catch {
          /* dado corrompido: tenta o formato antigo abaixo */
        }
      }
      const legacy = legacyInk(dict, id, pageIndex);
      if (legacy) out.push({ annotation: legacy, ref });
    }
  });
  return out;
}

/** Anotações da etapa 1 (só Ink, sem /EstudoData). */
function legacyInk(dict: PDFDict, id: string, page: number): Annotation | null {
  const inkList = dict.lookup(PDFName.of('InkList'));
  if (!(inkList instanceof PDFArray) || inkList.size() === 0) return null;
  const first = inkList.lookup(0);
  if (!(first instanceof PDFArray)) return null;
  const nums = first.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : 0));
  const points = [];
  for (let i = 0; i + 1 < nums.length; i += 2) points.push({ x: nums[i], y: nums[i + 1], pressure: 0.5 });
  const c = dict.lookup(PDFName.of('C'));
  const rgb = c instanceof PDFArray ? c.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : 0)) : [0, 0, 0];
  const hex = `#${rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
  const bs = dict.lookup(PDFName.of('BS'));
  const w = bs instanceof PDFDict ? bs.lookup(PDFName.of('W')) : null;
  return {
    id,
    page,
    kind: 'ink',
    tool: 'pen',
    color: hex,
    width: w instanceof PDFNumber ? w.asNumber() : 1.4,
    points,
    createdAt: 0,
  };
}
