import type { Annotation } from '../annotations/model';
import type { DeleteRef, ExtractedAnnotation } from '../annotations/pdfAnnotations';
import type { Paper } from '../notebook/paper';

export type WorkerRequest =
  | { id: number; type: 'extract'; bytes: Uint8Array }
  | { id: number; type: 'apply'; bytes: Uint8Array; upserts: Annotation[]; deletes: DeleteRef[]; sheets?: string[] }
  | { id: number; type: 'page'; bytes: Uint8Array; index: number }
  | { id: number; type: 'notebook'; color: string; paper: Paper; title: Uint8Array | null };

export type WorkerResponse =
  | { id: number; ok: true; extracted?: ExtractedAnnotation[]; bytes?: Uint8Array; pageCount?: number; missing?: number }
  | { id: number; ok: false; error: string; errorName: string };

/** Sem resposta neste tempo, o worker é dado como travado e recriado. */
const TIMEOUT_MS = 120_000;
/** Depois de um PDF deste tamanho o worker é encerrado: o Safari só devolve a memória assim. */
const HEAVY_BYTES = 40 * 1024 ** 2;

let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, { resolve: (r: WorkerResponse) => void; reject: (e: Error) => void }>();

/** O worker caiu ou travou: avisa quem esperava e deixa o próximo pedido criar outro. */
function discard(reason: string) {
  worker?.terminate();
  worker = null;
  const all = [...waiting.values()];
  waiting.clear();
  for (const w of all) w.reject(new Error(reason));
}

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./pdfWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      waiting.get(e.data.id)?.resolve(e.data);
      waiting.delete(e.data.id);
    };
    const crashed = () => discard('A leitura do PDF falhou no meio. O app tenta de novo.');
    worker.onerror = crashed;
    worker.onmessageerror = crashed;
  }
  return worker;
}

/** Liga o worker antes de precisar dele. */
export function warmWorker() {
  getWorker();
}

type NoId<T> = T extends unknown ? Omit<T, 'id'> : never;

async function call(req: NoId<WorkerRequest>): Promise<Extract<WorkerResponse, { ok: true }>> {
  const id = nextId++;
  const heavy = 'bytes' in req && req.bytes.byteLength > HEAVY_BYTES;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watchdog = () => {
    // Com o app em segundo plano o worker também para: isso não é travamento.
    if (document.visibilityState === 'hidden') timer = setTimeout(watchdog, TIMEOUT_MS);
    else discard('A leitura do PDF demorou demais. O app tenta de novo.');
  };
  try {
    const res = await new Promise<WorkerResponse>((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      timer = setTimeout(watchdog, TIMEOUT_MS);
      // Os bytes são entregues ao worker (sem cópia): quem chamou não pode mais usá-los.
      getWorker().postMessage({ ...req, id }, 'bytes' in req ? [req.bytes.buffer] : []);
    });
    if (res.ok) return res;
    const err = new Error(res.error);
    err.name = res.errorName;
    throw err;
  } finally {
    clearTimeout(timer);
    waiting.delete(id);
    if (heavy && !waiting.size) discard('');
  }
}

/** Lê as anotações de um PDF fora da tela principal. Consome os bytes. */
export async function extractInWorker(bytes: Uint8Array): Promise<ExtractedAnnotation[]> {
  return (await call({ type: 'extract', bytes })).extracted ?? [];
}

/** Aplica as mudanças num PDF fora da tela principal. Consome os bytes. */
export async function applyInWorker(bytes: Uint8Array, upserts: Annotation[], deletes: DeleteRef[], sheets?: string[]) {
  const res = await call({ type: 'apply', bytes, upserts, deletes, sheets });
  return { bytes: res.bytes!, pageCount: res.pageCount!, missing: res.missing ?? 0 };
}

/** Um PDF só com a página pedida. Consome os bytes. */
export async function pageInWorker(bytes: Uint8Array, index: number): Promise<Uint8Array> {
  return (await call({ type: 'page', bytes, index })).bytes!;
}

export async function notebookInWorker(color: string, paper: Paper, title: Uint8Array | null): Promise<Uint8Array> {
  return (await call({ type: 'notebook', color, paper, title })).bytes!;
}
