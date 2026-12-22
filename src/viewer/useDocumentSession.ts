/**
 * Sessão de um PDF aberto: carregar, salvar no aparelho, enviar ao Drive e buscar
 * a versão mais nova. A tela só mostra o que esta sessão informa.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { DocumentStore, type Changes } from '../annotations/documentStore';
import { AuthError } from '../auth/googleAuth';
import { AUTOSAVE_MS, UPLOAD_IDLE_MS } from '../config';
import type { Services } from '../services';
import type { FlushResult, SaveTarget } from '../sync/saveService';
import { extractInWorker } from '../workers/pdfWorkerClient';
import { loadPdf, readPageSizes, type PageSize, type PDFDocumentProxy } from './pdfjs';

export type SaveStatus =
  | { kind: 'idle' }
  | { kind: 'local' }
  | { kind: 'sending' }
  | { kind: 'sent' }
  | { kind: 'conflict'; name: string }
  | { kind: 'error'; message: string; needsLogin: boolean };

export type LoadedPdf = { doc: PDFDocumentProxy; sizes: PageSize[]; ink: DocumentStore };

let lastRevision = 0;
/** Número sempre crescente, para o salvamento saber se algo mudou durante um envio. */
const nextRevision = () => (lastRevision = Math.max(Date.now(), lastRevision + 1));

/** beforeReload: chamado antes de reabrir o PDF (a tela guarda a posição de leitura). */
export function useDocumentSession(fileId: string, services: Services, beforeReload: () => Promise<void>) {
  const { repo, store, saver } = services;
  /** Sobe para reabrir o PDF (quando chegou versão nova do Drive). */
  const [reloadKey, setReloadKey] = useState(0);
  const [loaded, setLoaded] = useState<LoadedPdf | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<SaveStatus>({ kind: 'idle' });
  const [hiddenVersion, setHiddenVersion] = useState(0);
  const target = useRef<SaveTarget | null>(null);
  /** Versão do Drive que está aberta na tela. */
  const remoteVersion = useRef('');
  const savedRevision = useRef(0);
  const beforeReloadRef = useRef(beforeReload);
  useEffect(() => {
    beforeReloadRef.current = beforeReload;
  });

  // Abrir o PDF.
  useEffect(() => {
    let alive = true;
    let doc: PDFDocumentProxy | null = null;
    (async () => {
      try {
        const opened = await repo.open(fileId);
        doc = await loadPdf(opened.bytes);
        const sizes = await readPageSizes(doc);
        const pending = await store.getPending(fileId);
        target.current = {
          fileId: opened.id,
          name: opened.name,
          parentId: opened.parentId,
          baseModifiedTime: pending?.baseModifiedTime ?? opened.modifiedTime,
          pageCount: sizes.length,
        };
        remoteVersion.current = opened.modifiedTime;
        const ink = new DocumentStore([], false);
        if (!alive) return;
        setLoaded({ doc, sizes, ink });
        // Anotações do arquivo: lidas em segundo plano, sem travar a abertura.
        void extractInWorker(opened.bytes).then((found) => {
          if (!alive) return;
          ink.loadFromFile(
            found.map((f) => f.annotation),
            pending ? { upserts: pending.upserts, deletes: pending.deletes } : undefined,
          );
          savedRevision.current = ink.revision;
          hideAppAnnotations(doc!, found.map((f) => f.ref).filter((r): r is string => !!r));
          if (found.length) setHiddenVersion((v) => v + 1);
        });
      } catch (err) {
        if (!alive) return;
        setLoadError(err instanceof AuthError ? 'Sua sessão do Google expirou. Volte e entre de novo.' : String((err as Error).message ?? err));
      }
    })();
    return () => {
      alive = false;
      void doc?.loadingTask.destroy();
    };
  }, [fileId, repo, store, reloadKey]);
  // Salvamento automático no aparelho: só as mudanças desde a versão do Drive.
  const lastDraft = useRef<Changes | null>(null);
  const saveLocal = useCallback(async () => {
    if (!loaded || !target.current || !loaded.ink.complete) return;
    if (savedRevision.current === loaded.ink.revision) return;
    savedRevision.current = loaded.ink.revision;
    const changes = loaded.ink.changes();
    lastDraft.current = changes;
    await saver.saveDraft(target.current, changes.upserts, changes.deletes, nextRevision());
    const empty = changes.upserts.length === 0 && changes.deletes.length === 0;
    setStatus((s) => (s.kind === 'sending' ? s : empty ? s : { kind: 'local' }));
  }, [loaded, saver]);

  useEffect(() => {
    const id = window.setInterval(() => void saveLocal(), AUTOSAVE_MS);
    return () => window.clearInterval(id);
  }, [saveLocal]);

  /** Lembra a posição de leitura agora (antes de reabrir o PDF). */
  const reload = useCallback(async () => {
    await beforeReloadRef.current();
    setReloadKey((k) => k + 1);
  }, []);

  const applyResult = useCallback(
    (res: FlushResult, sent: Changes | null) => {
      if (!loaded || !target.current) return;
      if (res.kind === 'saved') {
        if (sent) loaded.ink.markSynced(sent);
        target.current = { ...target.current, baseModifiedTime: res.file.modifiedTime };
        remoteVersion.current = res.file.modifiedTime;
        setStatus({ kind: 'sent' });
        // Havia mudanças de outro aparelho: reabre para mostrar tudo junto.
        if (res.merged) void reload();
      } else if (res.kind === 'conflict') {
        if (sent) loaded.ink.markSynced(sent);
        // Daqui em diante as anotações desta sessão vão para a cópia de conflito.
        target.current = {
          fileId: res.file.id,
          name: res.file.name,
          parentId: target.current.parentId,
          baseModifiedTime: res.file.modifiedTime,
          pageCount: target.current.pageCount,
        };
        setStatus({ kind: 'conflict', name: res.file.name });
      } else if (res.kind === 'error') {
        setStatus({
          kind: 'error',
          message: res.error instanceof AuthError ? 'Entre de novo no Google para enviar.' : res.error.message,
          needsLogin: res.error instanceof AuthError,
        });
      }
    },
    [loaded, reload],
  );

  /** Salva no aparelho e envia ao Drive. */
  const saveAndUpload = useCallback(async (): Promise<FlushResult | null> => {
    if (!loaded || !target.current) return null;
    await saveLocal();
    if (!(await store.getPending(target.current.fileId))) return null;
    const sent = lastDraft.current;
    setStatus({ kind: 'sending' });
    const res = await saver.flush(target.current.fileId);
    applyResult(res, sent);
    return res;
  }, [loaded, saveLocal, saver, store, applyResult]);

  // Envio automático: alguns segundos depois de parar de anotar.
  useEffect(() => {
    if (!loaded) return;
    let timer = 0;
    const off = loaded.ink.subscribe(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void saveAndUpload(), UPLOAD_IDLE_MS);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [loaded, saveAndUpload]);

  /** Ao voltar ao app: envia o que falta e busca a versão mais nova do Drive. */
  const catchUp = useCallback(async () => {
    if (!loaded || !target.current || !navigator.onLine) return;
    const res = await saveAndUpload();
    if (res && res.kind === 'saved') return; // se juntou algo, já reabriu
    try {
      const meta = await repo.peek(target.current.fileId);
      if (meta.modifiedTime !== remoteVersion.current && meta.modifiedTime !== target.current.baseModifiedTime) {
        await saveLocal();
        void reload();
      }
    } catch {
      /* sem internet ou sessão expirada: tenta de novo na próxima volta */
    }
  }, [loaded, saveAndUpload, saveLocal, repo, reload]);

  // Sair do app (tela de início, outro app) também conta como fechar.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void saveAndUpload();
      else void catchUp();
    };
    const onHide = () => void saveAndUpload();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('focus', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('focus', onVisibility);
    };
  }, [saveAndUpload, catchUp]);


  return { loaded, loadError, status, hiddenVersion, saveAndUpload, catchUp };
}

/** Esconde do pdf.js as anotações do app: o app as desenha por cima, editáveis. */
function hideAppAnnotations(doc: PDFDocumentProxy, refs: string[]) {
  for (const ref of refs) doc.annotationStorage.setValue(ref, { noView: true });
}
