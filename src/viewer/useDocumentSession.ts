/** Liga a sessão do PDF aberto (sync/documentSession.ts) ao React e ao pdf.js. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import type { Services } from '../services';
import { DocumentSession, type Loaded, type SessionState, type Viewer } from '../sync/documentSession';
import type { FlushResult } from '../sync/saveService';
import { applyInWorker, extractInWorker } from '../workers/pdfWorkerClient';
import { saveCover } from './cover';
import { completePageSizes, loadPdf, readPageSizes, type PDFDocumentProxy } from './pdfjs';

export type { SaveStatus } from '../sync/documentSession';
export type LoadedPdf = Loaded<PDFDocumentProxy>;

const viewer: Viewer<PDFDocumentProxy> = {
  load: loadPdf,
  pageCount: (doc) => doc.numPages,
  pageSizes: readPageSizes,
  completeSizes: completePageSizes,
  extract: extractInWorker,
  apply: async (bytes, { upserts, deletes }, sheets) => (await applyInWorker(bytes.slice(), upserts, deletes, sheets)).bytes,
  hide: (doc, refs) => {
    for (const ref of refs) doc.annotationStorage.setValue(ref, { noView: true });
  },
  destroy: (doc) => void doc.loadingTask.destroy(),
};

const opening: SessionState<PDFDocumentProxy> = { loaded: null, loadError: null, status: { kind: 'idle' }, hiddenVersion: 0, readOnly: null };
const noSubscription = () => () => undefined;

/** beforeSwap: chamado antes de trocar o PDF por uma versão nova (a tela guarda a posição de leitura). */
export function useDocumentSession(fileId: string, services: Services, beforeSwap: () => Promise<void>) {
  const { repo, store, saver, sync } = services;
  const [session, setSession] = useState<DocumentSession<PDFDocumentProxy> | null>(null);
  const beforeSwapRef = useRef(beforeSwap);
  useEffect(() => {
    beforeSwapRef.current = beforeSwap;
  });

  useEffect(() => {
    const s = new DocumentSession(fileId, { repo, store, saver, viewer, host: sync, beforeSwap: () => beforeSwapRef.current() });
    setSession(s);
    // Sair do app (tela de início, outro app) também conta como fechar: grava na hora e tenta enviar.
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return;
      void s.saveLocal();
      void s.upload();
    };
    const onPageHide = () => void s.saveLocal();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    // Capa para a biblioteca: na primeira pausa depois de abrir.
    const cover = window.setInterval(() => {
      const doc = s.getState().loaded?.doc;
      if (!doc || !s.isQuiet()) return;
      window.clearInterval(cover);
      void saveCover(store, fileId, doc).catch(() => undefined);
    }, 3000);
    return () => {
      window.clearInterval(cover);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      s.close();
    };
  }, [fileId, repo, store, saver, sync]);

  const state = useSyncExternalStore(session?.subscribe ?? noSubscription, session?.getState ?? (() => opening));
  /** Salva no aparelho e envia ao Drive. */
  const saveAndUpload = useCallback(async (): Promise<FlushResult | null> => session?.upload() ?? null, [session]);
  /** Envia o que falta e busca a versão mais nova do Drive. */
  const catchUp = useCallback(async () => session?.sync(), [session]);

  /** Acrescenta uma folha igual no fim do caderno. */
  const addSheet = useCallback(async () => session?.addSheet(crypto.randomUUID()), [session]);
  /** O PDF com tudo o que está na tela, para compartilhar. */
  const copy = useCallback(async () => {
    if (!session) throw new Error('O PDF ainda está abrindo.');
    return session.copy();
  }, [session]);

  return { ...state, saveAndUpload, catchUp, addSheet, copy };
}
