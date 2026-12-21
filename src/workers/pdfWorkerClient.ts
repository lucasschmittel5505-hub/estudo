import type { Annotation } from '../annotations/model';
import type { DeleteRef, ExtractedAnnotation } from '../annotations/pdfAnnotations';

export type WorkerRequest =
  | { id: number; type: 'extract'; bytes: Uint8Array }
  | { id: number; type: 'apply'; bytes: Uint8Array; upserts: Annotation[]; deletes: DeleteRef[] };

export type WorkerResponse =
  | { id: number; ok: true; extracted?: ExtractedAnnotation[]; bytes?: Uint8Array; pageCount?: number }
  | { id: number; ok: false; error: string; errorName: string };

let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, { resolve: (r: WorkerResponse) => void }>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./pdfWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      waiting.get(e.data.id)?.resolve(e.data);
      waiting.delete(e.data.id);
    };
  }
  return worker;
}

type NoId<T> = T extends unknown ? Omit<T, 'id'> : never;

function call(req: NoId<WorkerRequest>): Promise<WorkerResponse> {
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, { resolve });
    getWorker().postMessage({ ...req, id });
  });
}

function fail(res: Extract<WorkerResponse, { ok: false }>): never {
  const err = new Error(res.error);
  err.name = res.errorName;
  throw err;
}

/** Lê as anotações do app num PDF (manda uma cópia dos bytes para o worker). */
export async function extractInWorker(bytes: Uint8Array): Promise<ExtractedAnnotation[]> {
  const res = await call({ type: 'extract', bytes: bytes.slice() });
  if (!res.ok) fail(res);
  return res.extracted ?? [];
}

/** Aplica as mudanças num PDF fora da tela principal. */
export async function applyInWorker(bytes: Uint8Array, upserts: Annotation[], deletes: DeleteRef[]) {
  const res = await call({ type: 'apply', bytes: bytes.slice(), upserts, deletes });
  if (!res.ok) fail(res);
  return { bytes: res.bytes!, pageCount: res.pageCount! };
}
