/**
 * Trabalho pesado com o PDF (ler e gravar anotações) fora da tela principal,
 * para a interface continuar fluida mesmo com apostilas grandes.
 */
import { applyChanges, extractAnnotations } from '../annotations/pdfAnnotations';
import type { WorkerRequest, WorkerResponse } from './pdfWorkerClient';

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    if (req.type === 'extract') {
      const result = await extractAnnotations(req.bytes);
      const res: WorkerResponse = { id: req.id, ok: true, extracted: result };
      self.postMessage(res);
    } else {
      const { bytes, pageCount, missing } = await applyChanges(req.bytes, req.upserts, req.deletes);
      const res: WorkerResponse = { id: req.id, ok: true, bytes, pageCount, missing };
      (self as unknown as Worker).postMessage(res, [bytes.buffer]);
    }
  } catch (err) {
    const e = err as Error;
    const res: WorkerResponse = { id: req.id, ok: false, error: e.message, errorName: e.name };
    self.postMessage(res);
  }
};
