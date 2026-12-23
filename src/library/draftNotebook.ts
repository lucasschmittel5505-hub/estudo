import { titleImage } from '../notebook/coverTitle';
import type { Paper } from '../notebook/paper';

let last: { key: string; bytes: Promise<Uint8Array> } | null = null;

/** O PDF de um caderno novo. Pedir de novo o mesmo não o refaz. */
export function draftNotebook(name: string, color: string, paper: Paper): Promise<Uint8Array> {
  const key = JSON.stringify([name, color, paper]);
  if (last?.key === key) return last.bytes;
  const bytes = (async () => {
    const [{ notebookInWorker }, title] = await Promise.all([import('../workers/pdfWorkerClient'), titleImage(name)]);
    return notebookInWorker(color, paper, title);
  })();
  const mine = { key, bytes };
  last = mine;
  bytes.catch(() => last === mine && (last = null));
  return bytes;
}
