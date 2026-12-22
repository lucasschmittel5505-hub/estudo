/** Capa pequena do PDF, feita uma vez e guardada no aparelho (a do Drive expira e pede internet). */
import type { LocalStore } from '../storage/localStore';
import type { PDFDocumentProxy } from './pdfjs';

const WIDTH = 280;

export async function saveCover(store: LocalStore, fileId: string, doc: PDFDocumentProxy): Promise<void> {
  if (await store.getThumb(fileId)) return;
  const page = await doc.getPage(1);
  const viewport = page.getViewport({ scale: WIDTH / page.getViewport({ scale: 1 }).width });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = Math.min(viewport.height, WIDTH * 2);
  await page.render({ canvas, viewport }).promise;
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.75));
  // Libera a memória na hora: o Safari demora a recolher.
  canvas.width = canvas.height = 0;
  if (blob) await store.putThumb({ fileId, blob });
}
