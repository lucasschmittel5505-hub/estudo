/**
 * Gravação e leitura das anotações do app dentro do PDF.
 *
 * - Cada anotação vira uma anotação padrão do PDF (Ink, FreeText ou Square) com
 *   aparência própria (/AP): aparece igual no PDF Expert, GoodNotes, Arquivos etc.
 * - /NM começa com "estudo:" e /EstudoData guarda a anotação completa em JSON,
 *   para o app reabrir tudo editável, sem perda.
 * - A fita de esconder é gravada com a marca "oculta": os outros apps não a mostram.
 * - Grifos e traços de outros programas podem ser apagados no app; o resto deles
 *   nunca é alterado.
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
import { addSheets } from '../notebook/notebook';
import { annotationBounds, hexToRgb, type Annotation, type Bounds, type Pt } from './model';
import { HIGHLIGHT_ALPHA, renderOps, TOOL_STYLE, type PathOp, type PenOp, type TextOp } from './render';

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

/** O arquivo está danificado ou num formato que o gravador não entende. */
export class UnreadablePdfError extends Error {
  constructor() {
    super('Este PDF tem um formato que não aceita anotações.');
    this.name = 'UnreadablePdfError';
  }
}

const DATA_KEY = PDFName.of('EstudoData');
const NM = PDFName.of('NM');
const HIDDEN_FLAG = 2;
const PRINT_FLAG = 4;

/** Duas casas bastam (1/100 de ponto) e deixam o arquivo bem menor. */
const round2 = (n: number) => Math.round(n * 100) / 100;

/** A anotação em JSON, com os números arredondados. */
function toData(a: Annotation): PDFString | PDFHexString {
  const json = JSON.stringify(a, (key, value: unknown) => (typeof value === 'number' && key !== 'createdAt' ? round2(value) : value));
  // Texto simples ocupa um quarto do espaço; acentos e parênteses pedem o formato completo.
  return /^[\x20-\x7e]*$/.test(json) && !/[()\\]/.test(json) ? PDFString.of(json) : PDFHexString.fromText(json);
}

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

function penOpToPdf(op: PenOp, res: Resources): string {
  const [r, g, b] = hexToRgb(op.color);
  const out = ['q'];
  if (op.opacity < 1) {
    const key = `${op.opacity}|n`;
    if (!res.gs.has(key)) res.gs.set(key, res.gs.size);
    out.push(`/GS${res.gs.get(key)} gs`);
  }
  out.push(`${f(r)} ${f(g)} ${f(b)} RG`, '1 J', '1 j');
  for (const grp of op.groups) {
    const parts = [`${f(grp.width)} w`, `${f(grp.start.x)} ${f(grp.start.y)} m`];
    let p = grp.start;
    for (const [c, e] of grp.segs) {
      // Quadrática vira cúbica (o PDF só tem cúbicas).
      const c1 = { x: p.x + (2 / 3) * (c.x - p.x), y: p.y + (2 / 3) * (c.y - p.y) };
      const c2 = { x: e.x + (2 / 3) * (c.x - e.x), y: e.y + (2 / 3) * (c.y - e.y) };
      parts.push(`${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(e.x)} ${f(e.y)} c`);
      p = e;
    }
    parts.push('S');
    out.push(parts.join(' '));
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
    throw err instanceof RangeError ? err : new UnreadablePdfError(); // RangeError = faltou memória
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

/** Prefixo dos ids de anotações importadas de outros programas. */
export const FOREIGN_PREFIX = 'ext:';
export const foreignId = (ref: string) => `${FOREIGN_PREFIX}${ref}`;

export type ApplyResult = {
  bytes: Uint8Array;
  pageCount: number;
  /** Quantas anotações ficaram de fora porque a página delas não existe neste PDF. */
  missing: number;
};

/**
 * Anotação apagada. Para as de outros programas, sig confere que o objeto do PDF
 * ainda é o mesmo (outro programa pode ter renumerado os objetos do arquivo).
 */
export type DeleteRef = { id: string; sig?: string };

/** Assinatura de uma anotação de outro programa: tipo + retângulo arredondado. */
function signature(dict: PDFDict): string {
  const sub = dict.lookup(PDFName.of('Subtype'));
  const rect = dict.lookup(PDFName.of('Rect'));
  const r = rect instanceof PDFArray ? numbers(rect).map((n) => Math.round(n)) : [];
  return `${sub instanceof PDFName ? sub.decodeText() : '?'}:${r.join(',')}`;
}

/**
 * Aplica as mudanças do app sobre um PDF (que pode ser a versão mais nova do Drive,
 * com anotações feitas em outros programas no meio tempo):
 * - deletes: anotações do app ou de outros programas que foram apagadas no app;
 * - upserts: anotações do app criadas ou alteradas (substituem a versão anterior).
 * - sheets: folhas novas de um caderno, no fim (ids; as que já existem não se repetem).
 * Tudo o mais no arquivo fica como está. Aplicar duas vezes dá o mesmo resultado.
 */
export async function applyChanges(pdfBytes: Uint8Array, upserts: Annotation[], deletes: DeleteRef[], sheets: string[] = []): Promise<ApplyResult> {
  const doc = await loadDoc(pdfBytes);
  addSheets(doc, sheets);
  const ctx = doc.context;
  const pages = doc.getPages();
  // Também as de fora: se a exclusão foi desfeita, a anotação voltou como cópia do app.
  const gone = new Set([...deletes, ...upserts].map((a) => a.id));
  // Uma anotação de fora regravada pelo app substitui a original (senão ficaria dobrada).
  const foreignGone = new Set([
    ...deletes.filter((d) => d.sig).map((d) => `${d.id}|${d.sig}`),
    ...upserts.filter((a) => a.foreign).map((a) => `${a.id}|${a.foreign}`),
  ]);

  for (const page of pages) {
    const annots = getAnnots(page);
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const raw = annots.get(i);
      const dict = annots.lookup(i);
      if (!(dict instanceof PDFDict)) continue;
      const own = appId(dict);
      if (own) {
        if (gone.has(own)) {
          annots.remove(i);
          deleteAnnotObjects(doc, raw, dict);
        }
      } else if (raw instanceof PDFRef && foreignGone.has(`${foreignId(refString(raw))}|${signature(dict)}`)) {
        annots.remove(i);
        ctx.delete(raw);
      }
    }
  }

  let font: PDFFont | null = null;
  if (upserts.some((a) => a.kind === 'text')) font = await doc.embedFont(StandardFonts.Helvetica);

  let missing = 0;
  for (const original of upserts) {
    const { foreign: _drop, ...a } = original;
    const page = pages[a.page];
    if (!page) {
      missing++;
      continue;
    }
    const rect = annotationBounds(a);
    const res: Resources = { gs: new Map(), usesFont: false };
    const content = renderOps(a)
      .map((op) => (op.type === 'text' ? textOpToPdf(op, font!, res) : op.type === 'pen' ? penOpToPdf(op, res) : pathOpToPdf(op, res)))
      .join('\n');

    const resources: Record<string, unknown> = {};
    if (res.gs.size) {
      const gs: Record<string, unknown> = {};
      for (const [key, idx] of res.gs) {
        const [op, blend] = key.split('|');
        gs[`GS${idx}`] = { Type: 'ExtGState', CA: Number(op), ca: Number(op), BM: blend === 'm' ? 'Multiply' : 'Normal' };
      }
      resources.ExtGState = gs;
    }
    if (res.usesFont && font) resources.Font = { Helv: font.ref };

    const appearance = ctx.register(
      ctx.flateStream(content, { Type: 'XObject', Subtype: 'Form', BBox: rect, Resources: resources as never }),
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
    if (a.kind === 'highlight') {
      // QuadPoints na ordem que o Acrobat, o Preview e o PDF Expert usam.
      const quads = a.rects.flatMap(([x0, y0, x1, y1]) => [x0, y1, x1, y1, x0, y0, x1, y0]);
      dict = ctx.obj({ ...common, Subtype: 'Highlight', QuadPoints: quads, CA: HIGHLIGHT_ALPHA });
    } else if (a.kind === 'text') {
      dict = ctx.obj({ ...common, Subtype: 'FreeText', DA: PDFString.of(`/Helv ${f(a.fontSize)} Tf ${f(r)} ${f(g)} ${f(b)} rg`) });
      dict.set(PDFName.of('Contents'), PDFHexString.fromText(a.lines.join('\n')));
    } else if (a.kind === 'tape') {
      dict = ctx.obj({ ...common, Subtype: 'Square', IC: [r, g, b], BS: { W: 0 } });
    } else {
      dict = ctx.obj({ ...common, Subtype: 'Ink', InkList: [a.points.flatMap((p) => [round2(p.x), round2(p.y)])], BS: { Type: 'Border', W: a.width, S: 'S' } });
      if (a.kind === 'ink' && a.tool === 'highlighter') dict.set(PDFName.of('CA'), PDFNumber.of(TOOL_STYLE.highlighter.opacity));
    }
    dict.set(NM, PDFString.of(`${APP_ANNOTATION_PREFIX}${a.id}`));
    dict.set(PDFName.of('T'), PDFString.of('Acanto'));
    dict.set(PDFName.of('M'), PDFString.fromDate(new Date(a.createdAt || Date.now())));
    dict.set(DATA_KEY, toData(a));
    page.node.addAnnot(ctx.register(dict));
  }

  return { bytes: await doc.save(), pageCount: pages.length, missing };
}

/**
 * Lê as anotações do PDF que o app sabe editar:
 * - as do próprio app (inclusive as da primeira versão);
 * - grifos e traços feitos em outros programas, para poderem ser apagados aqui.
 * As demais (notas, formas de outros programas...) ficam com o pdf.js, só para ver.
 */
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
      const ref = raw instanceof PDFRef ? refString(raw) : null;
      const id = appId(dict);
      if (!id) {
        const imported = ref ? importForeign(dict, ref, pageIndex) : null;
        if (imported) out.push({ annotation: imported, ref });
        continue;
      }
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

const numbers = (arr: PDFArray) => arr.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : 0));

function colorOf(dict: PDFDict, fallback: string): string {
  const c = dict.lookup(PDFName.of('C'));
  if (!(c instanceof PDFArray) || c.size() !== 3) return fallback;
  return `#${numbers(c)
    .map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0'))
    .join('')}`;
}

function opacityOf(dict: PDFDict): number {
  const ca = dict.lookup(PDFName.of('CA'));
  return ca instanceof PDFNumber ? ca.asNumber() : 1;
}

/** Grifo ou traço de outro programa, no formato do app. */
function importForeign(dict: PDFDict, ref: string, page: number): Annotation | null {
  const subtype = dict.lookup(PDFName.of('Subtype'));
  if (!(subtype instanceof PDFName)) return null;
  const flags = dict.lookup(PDFName.of('F'));
  if (flags instanceof PDFNumber && flags.asNumber() & HIDDEN_FLAG) return null;
  const base = { id: foreignId(ref), page, createdAt: 0, foreign: signature(dict) };

  if (subtype.decodeText() === 'Highlight') {
    const qp = dict.lookup(PDFName.of('QuadPoints'));
    if (!(qp instanceof PDFArray) || qp.size() < 8) return null;
    const n = numbers(qp);
    const rects: Bounds[] = [];
    for (let i = 0; i + 7 < n.length; i += 8) {
      const xs = [n[i], n[i + 2], n[i + 4], n[i + 6]];
      const ys = [n[i + 1], n[i + 3], n[i + 5], n[i + 7]];
      rects.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
    }
    return { ...base, kind: 'highlight', color: colorOf(dict, '#ffd60a'), rects };
  }

  if (subtype.decodeText() === 'Ink') {
    const inkList = dict.lookup(PDFName.of('InkList'));
    // Só traços de um caminho: os de vários ficam com o pdf.js (seriam apagados juntos).
    if (!(inkList instanceof PDFArray) || inkList.size() !== 1) return null;
    const path = inkList.lookup(0);
    if (!(path instanceof PDFArray) || path.size() < 2) return null;
    const n = numbers(path);
    const points = [];
    for (let i = 0; i + 1 < n.length; i += 2) points.push({ x: n[i], y: n[i + 1], pressure: 0.5 });
    const bs = dict.lookup(PDFName.of('BS'));
    const w = bs instanceof PDFDict ? bs.lookup(PDFName.of('W')) : null;
    return {
      ...base,
      kind: 'ink',
      tool: opacityOf(dict) < 0.7 ? 'highlighter' : 'pen',
      color: colorOf(dict, '#000000'),
      width: w instanceof PDFNumber ? w.asNumber() : 1,
      points,
    };
  }
  return null;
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
