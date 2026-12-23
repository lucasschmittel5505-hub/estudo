/**
 * Carregamento do pdf.js (versão "legacy", compatível com versões mais antigas do Safari).
 */
import {
  AnnotationMode,
  getDocument,
  GlobalWorkerOptions,
  OPS,
  type PageViewport,
  type PDFDocumentProxy,
  type PDFPageProxy,
  PDFWorker,
} from 'pdfjs-dist/legacy/build/pdf.mjs';

import { PDFJS_ASSETS } from '../config';
import { activity } from './activity';
import { figureBoxes, type Box } from './pageFigures';
import workerUrl from './pdfjsWorker?worker&url';
import type { FontWidths } from './textChars';

GlobalWorkerOptions.workerSrc = workerUrl;

export type { PageViewport, PDFDocumentProxy, PDFPageProxy };

/**
 * Cada PDF tem o seu processo do pdf.js (fechar o PDF devolve toda a memória dele). O
 * próximo já fica ligado: carregar o programa do pdf.js é boa parte da espera ao abrir.
 */
let spare: PDFWorker | null = null;
const workers = new WeakMap<PDFDocumentProxy, PDFWorker>();

export function warmPdf() {
  spare ??= new PDFWorker();
}

export function closePdf(doc: PDFDocumentProxy) {
  void doc.loadingTask.destroy().finally(() => workers.get(doc)?.destroy());
}

export async function loadPdf(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const worker = spare ?? new PDFWorker();
  spare = null;
  try {
    const doc = await openPdf(bytes, worker);
    workers.set(doc, worker);
    return doc;
  } catch (err) {
    worker.destroy();
    throw err;
  }
}

function openPdf(bytes: Uint8Array, worker: PDFWorker): Promise<PDFDocumentProxy> {
  return getDocument({
    worker,
    // O pdf.js transfere o buffer para o worker; manda uma cópia para manter o original.
    data: bytes.slice(),
    cMapUrl: `${PDFJS_ASSETS}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${PDFJS_ASSETS}standard_fonts/`,
    wasmUrl: `${PDFJS_ASSETS}wasm/`,
    iccUrl: `${PDFJS_ASSETS}iccs/`,
  }).promise;
}

export type PageSize = { width: number; height: number };

/** Páginas medidas antes de abrir; o resto é medido com o PDF já na tela. */
const FIRST_SIZES = 12;

async function sizeOf(doc: PDFDocumentProxy, index: number): Promise<PageSize> {
  const vp = (await doc.getPage(index + 1)).getViewport({ scale: 1 });
  return { width: vp.width, height: vp.height };
}

/**
 * Tamanho de cada página em pontos, já considerando a rotação. Em PDFs longos, só as
 * primeiras são medidas de verdade e as outras supõem o tamanho da primeira:
 * completePageSizes() confere depois, sem segurar a abertura.
 */
export async function readPageSizes(doc: PDFDocumentProxy): Promise<PageSize[]> {
  const n = Math.min(FIRST_SIZES, doc.numPages);
  const known = await Promise.all(Array.from({ length: n }, (_, i) => sizeOf(doc, i)));
  return Array.from({ length: doc.numPages }, (_, i) => known[i] ?? known[0]);
}

/** Mede as páginas que readPageSizes supôs. null se todas já estavam certas. */
export async function completePageSizes(doc: PDFDocumentProxy, sizes: PageSize[]): Promise<PageSize[] | null> {
  const out = [...sizes];
  let changed = false;
  for (let i = FIRST_SIZES; i < out.length; i += 24) {
    const part = await Promise.all(Array.from({ length: Math.min(24, out.length - i) }, (_, k) => sizeOf(doc, i + k)));
    part.forEach((s, k) => {
      const old = out[i + k];
      if (Math.abs(old.width - s.width) < 0.01 && Math.abs(old.height - s.height) < 0.01) return;
      out[i + k] = s;
      changed = true;
    });
  }
  return changed ? out : null;
}

/**
 * Desenha a página num canvas novo, com fundo transparente. Cede a vez à caneta entre um
 * pedaço e outro. null se foi cancelado. region: só uma parte, em pixels do resultado.
 */
export async function renderPage(
  page: PDFPageProxy,
  scale: number,
  signal: AbortSignal,
  opts: { region?: { x: number; y: number; w: number; h: number }; background?: string; } = {},
): Promise<HTMLCanvasElement | null> {
  if (signal.aborted) return null;
  const { region } = opts;
  const viewport = page.getViewport({ scale, offsetX: region ? -region.x : 0, offsetY: region ? -region.y : 0 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(region?.w ?? viewport.width));
  canvas.height = Math.max(1, Math.round(region?.h ?? viewport.height));
  // Pede o contexto antes do pdf.js: ele pediria um sem transparência (página preta).
  if (!canvas.getContext('2d')) return null;
  const task = page.render({
    canvas,
    viewport,
    annotationMode: AnnotationMode.ENABLE_STORAGE,
    background: opts.background ?? 'rgba(0,0,0,0)',
  });
  task.onContinue = (next: () => void) => activity.whenFree(next);
  const stop = () => task.cancel();
  signal.addEventListener('abort', stop);
  try {
    await task.promise;
    keepWidths(page, task);
    keepFigures(page, task);
    return canvas;
  } catch {
    releaseCanvas(canvas);
    return null;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

/** Devolve a memória do canvas na hora (o Safari demora a recolher). */
export function releaseCanvas(c: HTMLCanvasElement) {
  c.width = 0;
  c.height = 0;
}

const figures = new WeakMap<PDFPageProxy, Box[]>();
/** Onde estão as imagens desta página (só depois de desenhada uma vez). undefined: não deu para saber. */
export const figuresOf = (page: PDFPageProxy) => figures.get(page);

type Internals = { _internalRenderTask?: { operatorList?: { fnArray: number[]; argsArray: unknown[][] } } };

function keepFigures(page: PDFPageProxy, task: unknown) {
  if (figures.has(page)) return;
  try {
    const list = (task as Internals)._internalRenderTask?.operatorList;
    if (list) figures.set(page, figureBoxes(list, page.getViewport({ scale: 1 })));
  } catch {
    /* sem saber onde estão as imagens, o papel noturno não mexe na página */
  }
}

const widthsOf = new WeakMap<PDFPageProxy, FontWidths>();
export const fontWidths = (page: PDFPageProxy) => widthsOf.get(page);

/**
 * Larguras das letras que apareceram na página: o pdf.js já as leu para desenhar, então
 * sai de graça. É um detalhe interno dele; se mudar, o grifo volta a medir por estimativa.
 */
function keepWidths(page: PDFPageProxy, task: unknown) {
  if (widthsOf.has(page)) return;
  try {
    const list = (task as Internals)._internalRenderTask?.operatorList;
    if (!list) return;
    const out: FontWidths = new Map();
    let font: Map<string, number> | null = null;
    const stack: (Map<string, number> | null)[] = [];
    for (let i = 0; i < list.fnArray.length; i++) {
      const fn = list.fnArray[i];
      if (fn === OPS.save) stack.push(font);
      else if (fn === OPS.restore) font = stack.pop() ?? font;
      else if (fn === OPS.setFont) {
        const name = String(list.argsArray[i][0]);
        font = out.get(name) ?? new Map();
        out.set(name, font);
      } else if (fn === OPS.showText && font) {
        for (const g of list.argsArray[i][0] as ({ unicode?: string; width?: number } | number)[]) {
          if (typeof g !== 'object' || !g?.unicode || !g.width) continue;
          font.set(g.unicode, g.width);
          const plain = g.unicode.normalize('NFKC');
          if (plain !== g.unicode) font.set(plain, g.width);
        }
      }
    }
    widthsOf.set(page, out);
  } catch {
    /* sem larguras reais: fica a estimativa */
  }
}
