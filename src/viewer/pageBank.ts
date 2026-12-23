/**
 * As páginas que estavam à vista quando um PDF saiu da tela, prontas: ao voltar à aba, a
 * mesma imagem reaparece no primeiro quadro, sem desenhar nada de novo.
 */
import type { PDFDocumentProxy, PDFPageProxy } from './pdfjs';

export type BankedPage = { canvas: HTMLCanvasElement; density: number; version: string };
type Entry = BankedPage & { doc: object; index: number };

/** Pixels guardados ao todo (4 bytes cada): umas cinco páginas na resolução do iPad. */
const MAX_PIXELS = 26_000_000;

let entries: Entry[] = [];
const closed = new WeakSet<object>();
const release = (c: HTMLCanvasElement) => void (c.width = c.height = 0);

export function bankPage(doc: object, index: number, { canvas, density, version }: BankedPage) {
  // O PDF fechou antes de a tela dele sair: ninguém volta para buscar.
  if (closed.has(doc)) return release(canvas);
  takePage(doc, index, null);
  entries.push({ doc, index, canvas, density, version });
  const total = () => entries.reduce((n, e) => n + e.canvas.width * e.canvas.height, 0);
  while (entries.length && total() > MAX_PIXELS) release(entries.shift()!.canvas);
}

/** Entrega a imagem (quem recebe passa a ser o dono). version diferente: não serve mais e é descartada. */
export function takePage(doc: object, index: number, version: string | null): BankedPage | null {
  const at = entries.findIndex((e) => e.doc === doc && e.index === index);
  if (at < 0) return null;
  const [found] = entries.splice(at, 1);
  if (found.version === version) return found;
  release(found.canvas);
  return null;
}

/** O PDF foi fechado. */
export function dropPages(doc: object) {
  closed.add(doc);
  for (const e of entries) if (e.doc === doc) release(e.canvas);
  entries = entries.filter((e) => e.doc !== doc);
  proxies.delete(doc);
}

const proxies = new WeakMap<object, Map<number, PDFPageProxy>>();

/** A página do pdf.js, se já foi pedida antes: evita um quadro em branco esperando por ela. */
export const knownPage = (doc: PDFDocumentProxy, index: number): PDFPageProxy | null => proxies.get(doc)?.get(index) ?? null;

export async function getPage(doc: PDFDocumentProxy, index: number): Promise<PDFPageProxy> {
  const page = await doc.getPage(index + 1);
  let map = proxies.get(doc);
  if (!map) proxies.set(doc, (map = new Map()));
  map.set(index, page);
  return page;
}
