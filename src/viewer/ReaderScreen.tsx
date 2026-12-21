/**
 * Leitor: rolagem contínua, zoom com pinça, caneta e salvamento.
 *
 * Layout: tudo (páginas, margens, espaços) é medido em pontos do PDF e multiplicado
 * pela escala atual. Assim o zoom é proporcional e a pinça fica precisa.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { AuthError } from '../auth/googleAuth';
import { AUTOSAVE_MS } from '../config';
import type { LibraryEntry } from '../repo/libraryRepository';
import type { Services } from '../services';
import type { ViewState } from '../storage/localStore';
import type { FlushResult, SaveTarget } from '../sync/saveService';
import { Icon } from '../ui/Icon';
import { DocumentStore } from '../annotations/documentStore';
import { extractInWorker } from '../workers/pdfWorkerClient';
import { PdfPage, type PenSettings } from './PdfPage';
import { loadPdf, readPageSizes, type PageSize, type PDFDocumentProxy } from './pdfjs';

const MARGIN = 10; // pontos
const GAP = 10; // pontos
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 6;
const PEN: PenSettings = { color: '#111111', width: 1.4 };

type PdfEntry = Extract<LibraryEntry, { kind: 'pdf' }>;

export type SaveStatus =
  | { kind: 'idle' }
  | { kind: 'local' }
  | { kind: 'sending' }
  | { kind: 'sent' }
  | { kind: 'conflict'; name: string }
  | { kind: 'error'; message: string; needsLogin: boolean };

type Props = {
  entry: PdfEntry;
  services: Services;
  onClose: (lastSave: Promise<FlushResult | null>) => void;
};

type Loaded = { doc: PDFDocumentProxy; sizes: PageSize[]; ink: DocumentStore };

let lastRevision = 0;
/** Número sempre crescente, para o salvamento saber se algo mudou durante um envio. */
const nextRevision = () => (lastRevision = Math.max(Date.now(), lastRevision + 1));

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function ReaderScreen({ entry, services, onClose }: Props) {
  const { repo, store, saver } = services;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [containerW, setContainerW] = useState(0);
  const [range, setRange] = useState<[number, number]>([0, 2]);
  const [currentPage, setCurrentPage] = useState(0);
  const [pinching, setPinching] = useState(false);
  const [fingerDraw, setFingerDraw] = useState(false);
  const [status, setStatus] = useState<SaveStatus>({ kind: 'idle' });
  const [gotoOpen, setGotoOpen] = useState(false);
  const [, forceRender] = useState(0);
  const [hiddenVersion, setHiddenVersion] = useState(0);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const target = useRef<SaveTarget | null>(null);
  const pendingScroll = useRef<{ left: number; top: number } | null>(null);
  const afterZoom = useRef<(() => void) | null>(null);
  const restored = useRef(false);

  // Abrir o PDF.
  useEffect(() => {
    let alive = true;
    let doc: PDFDocumentProxy | null = null;
    (async () => {
      try {
        const opened = await repo.open(entry.id);
        doc = await loadPdf(opened.bytes);
        const sizes = await readPageSizes(doc);
        const pending = await store.getPending(entry.id);
        target.current = {
          fileId: opened.id,
          name: opened.name,
          parentId: opened.parentId,
          baseModifiedTime: pending?.baseModifiedTime ?? opened.modifiedTime,
        };
        const fullPending = pending?.mode === 'replace';
        const ink = new DocumentStore(pending?.annotations ?? [], fullPending);
        if (!alive) return;
        setLoaded({ doc, sizes, ink });
        // Anotações antigas do app: lidas em segundo plano, sem travar a abertura.
        void extractInWorker(opened.bytes).then((found) => {
          if (!alive) return;
          if (!fullPending) ink.loadExisting(found.map((f) => f.annotation));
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
  }, [entry.id, repo, store]);

  // Largura disponível.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setContainerW(el.clientWidth));
    ro.observe(el);
    setContainerW(el.clientWidth);
    return () => ro.disconnect();
  }, [loaded]);

  const layout = useMemo(() => {
    if (!loaded || containerW === 0) return null;
    const maxW = Math.max(...loaded.sizes.map((s) => s.width));
    const fit = containerW / (maxW + 2 * MARGIN);
    const scale = fit * zoom;
    const tops: number[] = [];
    let y = MARGIN;
    for (const s of loaded.sizes) {
      tops.push(y);
      y += s.height + GAP;
    }
    const contentW = (maxW + 2 * MARGIN) * scale;
    const contentH = (y - GAP + MARGIN) * scale;
    return { fit, scale, tops, maxW, contentW, contentH };
  }, [loaded, containerW, zoom]);

  // Quais páginas estão perto da tela (só elas ficam renderizadas).
  const updateRange = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !layout || !loaded) return;
    const { tops, scale } = layout;
    const viewTop = el.scrollTop / scale;
    const viewBottom = (el.scrollTop + el.clientHeight) / scale;
    let first = 0;
    while (first < tops.length - 1 && tops[first] + loaded.sizes[first].height < viewTop) first++;
    let last = first;
    while (last < tops.length - 1 && tops[last + 1] < viewBottom) last++;
    const a = Math.max(0, first - 1);
    const b = Math.min(tops.length - 1, last + 1);
    setRange((prev) => (prev[0] === a && prev[1] === b ? prev : [a, b]));
    const probe = viewTop + (viewBottom - viewTop) / 3;
    let cur = 0;
    while (cur < tops.length - 1 && tops[cur + 1] <= probe) cur++;
    setCurrentPage(cur);
  }, [layout, loaded]);

  // Última posição de leitura: busca uma vez e aplica quando o zoom salvo estiver em vigor.
  const restoreTo = useRef<ViewState | null>(null);
  useEffect(() => {
    if (!loaded || restored.current) return;
    restored.current = true;
    void store.getView(entry.id).then((view) => {
      if (!view) return;
      restoreTo.current = { ...view, page: clamp(view.page, 0, loaded.sizes.length - 1) };
      setZoom(clamp(view.zoom, MIN_ZOOM, MAX_ZOOM));
      forceRender((n) => n + 1);
    });
  }, [loaded, entry.id, store]);

  // Depois de cada mudança de zoom/layout: aplica a rolagem combinada.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !layout || !loaded) return;
    const view = restoreTo.current;
    if (view && Math.abs(view.zoom - zoom) < 0.001) {
      restoreTo.current = null;
      el.scrollTop = (layout.tops[view.page] + view.offsetInPage * loaded.sizes[view.page].height) * layout.scale;
    }
    if (afterZoom.current) {
      afterZoom.current();
      afterZoom.current = null;
    }
    const ps = pendingScroll.current;
    if (ps) {
      pendingScroll.current = null;
      el.scrollLeft = ps.left;
      el.scrollTop = ps.top;
    }
    updateRange();
  });

  // Guardar posição de leitura (com atraso, para não gravar a cada pixel).
  const viewTimer = useRef<number | undefined>(undefined);
  const onScroll = () => {
    updateRange();
    window.clearTimeout(viewTimer.current);
    viewTimer.current = window.setTimeout(() => {
      const el = scrollRef.current;
      if (!el || !layout || !loaded) return;
      const top = el.scrollTop / layout.scale;
      let page = 0;
      while (page < layout.tops.length - 1 && layout.tops[page + 1] <= top) page++;
      const offsetInPage = clamp((top - layout.tops[page]) / loaded.sizes[page].height, 0, 1);
      void store.setView(entry.id, { page, zoom, offsetInPage, updatedAt: Date.now() });
    }, 400);
  };

  // Pinça para zoom e travas de toque (caneta não rola a página).
  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content || !layout) return;
    type Pinch = {
      d0: number;
      fx: number;
      fy: number;
      cx: number;
      cy: number;
      k: number;
      tx: number;
      ty: number;
      pages: HTMLElement[];
      frame: number;
    };
    let pinch: Pinch | null = null;
    const isStylus = (t: Touch) => (t as Touch & { touchType?: string }).touchType === 'stylus';
    const mid = (a: Touch, b: Touch) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });

    // Durante a pinça, estica só as páginas que estão na tela (camadas pequenas),
    // em vez do documento inteiro, e aplica uma vez por quadro da tela.
    const paint = () => {
      if (!pinch) return;
      pinch.frame = 0;
      const t = `translate(${pinch.tx}px, ${pinch.ty}px) scale(${pinch.k})`;
      for (const pg of pinch.pages) pg.style.transform = t;
    };

    const onStart = (e: TouchEvent) => {
      const touches = Array.from(e.touches);
      if (touches.some(isStylus)) {
        e.preventDefault();
        return;
      }
      if (fingerDraw && touches.length === 1) {
        e.preventDefault();
        return;
      }
      if (touches.length === 2) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const m = mid(touches[0], touches[1]);
        const fx = m.x - rect.left;
        const fy = m.y - rect.top;
        const cx = el.scrollLeft + fx - content.offsetLeft;
        const cy = el.scrollTop + fy;
        const pages = Array.from(content.querySelectorAll<HTMLElement>('.page'));
        for (const pg of pages) pg.style.transformOrigin = `${cx - pg.offsetLeft}px ${cy - pg.offsetTop}px`;
        content.classList.add('pinching');
        pinch = {
          d0: Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY),
          fx,
          fy,
          cx,
          cy,
          k: 1,
          tx: 0,
          ty: 0,
          pages,
          frame: 0,
        };
        setPinching(true);
      }
    };
    const onMove = (e: TouchEvent) => {
      const touches = Array.from(e.touches);
      if (touches.some(isStylus) || (fingerDraw && touches.length === 1)) {
        e.preventDefault();
        return;
      }
      if (!pinch || touches.length !== 2) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const m = mid(touches[0], touches[1]);
      const d = Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
      pinch.k = clamp(zoom * (d / pinch.d0), MIN_ZOOM, MAX_ZOOM) / zoom;
      pinch.tx = m.x - rect.left - pinch.fx;
      pinch.ty = m.y - rect.top - pinch.fy;
      if (!pinch.frame) pinch.frame = requestAnimationFrame(paint);
    };
    const onEnd = (e: TouchEvent) => {
      if (!pinch || e.touches.length >= 2) return;
      const p = pinch;
      pinch = null;
      if (p.frame) cancelAnimationFrame(p.frame);
      // As páginas continuam esticadas até o novo zoom estar desenhado (sem piscar).
      afterZoom.current = () => {
        for (const pg of p.pages) {
          pg.style.transform = '';
          pg.style.transformOrigin = '';
        }
        content.classList.remove('pinching');
      };
      const newZoom = zoom * p.k;
      const newContentW = layout.contentW * p.k;
      const ml = Math.max(0, (el.clientWidth - newContentW) / 2);
      pendingScroll.current = {
        left: Math.max(0, p.cx * p.k + ml - (p.fx + p.tx)),
        top: Math.max(0, p.cy * p.k - (p.fy + p.ty)),
      };
      setPinching(false);
      if (Math.abs(p.k - 1) > 0.001) setZoom(newZoom);
      else {
        pendingScroll.current = null;
        afterZoom.current?.();
        afterZoom.current = null;
      }
    };
    el.addEventListener('touchstart', onStart, { passive: false });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    // Gestos próprios do Safari (zoom da página inteira) ficam desligados.
    const stopGesture = (e: Event) => e.preventDefault();
    el.addEventListener('gesturestart', stopGesture);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
      el.removeEventListener('gesturestart', stopGesture);
    };
  }, [layout, zoom, fingerDraw]);

  // Atualiza os botões de desfazer/refazer quando os traços mudam.
  useEffect(() => loaded?.ink.subscribe(() => forceRender((n) => n + 1)), [loaded]);

  // Salvamento automático no aparelho.
  const savedRevision = useRef(0);
  const saveLocal = useCallback(async () => {
    if (!loaded || !target.current || savedRevision.current === loaded.ink.revision) return;
    savedRevision.current = loaded.ink.revision;
    const ink = loaded.ink;
    await saver.saveDraft(target.current, ink.all(), ink.complete ? 'replace' : 'append', nextRevision());
    setStatus((s) => (s.kind === 'sending' ? s : { kind: 'local' }));
  }, [loaded, saver]);

  useEffect(() => {
    const id = window.setInterval(() => void saveLocal(), AUTOSAVE_MS);
    return () => window.clearInterval(id);
  }, [saveLocal]);

  const applyResult = useCallback(
    (res: FlushResult) => {
      if (!loaded || !target.current) return;
      if (res.kind === 'saved') {
        target.current = { ...target.current, baseModifiedTime: res.file.modifiedTime };
        setStatus({ kind: 'sent' });
      } else if (res.kind === 'conflict') {
        // Daqui em diante as anotações desta sessão vão para a cópia de conflito.
        target.current = {
          fileId: res.file.id,
          name: res.file.name,
          parentId: target.current.parentId,
          baseModifiedTime: res.file.modifiedTime,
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
    [loaded],
  );

  /** Salva no aparelho e envia ao Drive. */
  const saveAndUpload = useCallback(async (): Promise<FlushResult | null> => {
    if (!loaded || !target.current) return null;
    await saveLocal();
    if (!(await store.getPending(target.current.fileId))) return null;
    setStatus({ kind: 'sending' });
    const res = await saver.flush(target.current.fileId);
    applyResult(res);
    return res;
  }, [loaded, saveLocal, saver, store, applyResult]);

  // Sair do app (tela de início, outro app) também conta como fechar.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void saveAndUpload();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, [saveAndUpload]);

  const close = () => onClose(saveAndUpload());

  const goToPage = (n: number) => {
    const el = scrollRef.current;
    if (!el || !layout || !loaded) return;
    const page = clamp(n, 0, loaded.sizes.length - 1);
    el.scrollTop = (layout.tops[page] - MARGIN / 2) * layout.scale;
    setGotoOpen(false);
  };

  const ink = loaded?.ink;
  const pageCount = loaded?.sizes.length ?? 0;

  return (
    <div className="reader">
      <header className="reader-bar">
        <button className="bar-button" onClick={close} aria-label="Voltar para a biblioteca">
          <Icon name="chevron-left" />
          <span className="bar-button-label">Biblioteca</span>
        </button>
        <div className="reader-title" title={entry.name}>
          {entry.name.replace(/\.pdf$/i, '')}
        </div>
        <div className="reader-tools">
          <StatusBadge status={status} />
          <button
            className="icon-button"
            onClick={() => ink?.undo()}
            disabled={!ink?.canUndo()}
            aria-label="Desfazer"
          >
            <Icon name="undo" />
          </button>
          <button
            className="icon-button"
            onClick={() => ink?.redo()}
            disabled={!ink?.canRedo()}
            aria-label="Refazer"
          >
            <Icon name="redo" />
          </button>
          <button
            className={fingerDraw ? 'icon-button toggled' : 'icon-button'}
            onClick={() => setFingerDraw((v) => !v)}
            aria-pressed={fingerDraw}
            aria-label="Desenhar com o dedo"
            title="Desenhar com o dedo"
          >
            <Icon name="hand" />
          </button>
          <button className="page-pill" onClick={() => setGotoOpen((v) => !v)} disabled={!pageCount}>
            {pageCount ? `${currentPage + 1} / ${pageCount}` : '–'}
          </button>
        </div>
      </header>

      {gotoOpen && <GoToPage count={pageCount} current={currentPage} onGo={goToPage} onCancel={() => setGotoOpen(false)} />}

      {loadError ? (
        <div className="center-message">
          <p>Não foi possível abrir este PDF.</p>
          <p className="muted">{loadError}</p>
        </div>
      ) : !loaded ? (
        <div className="center-message">
          <div className="spinner" />
          <p className="muted">Abrindo…</p>
        </div>
      ) : null}

      <div
        ref={scrollRef}
        className={fingerDraw ? 'reader-scroll finger-draw' : 'reader-scroll'}
        onScroll={onScroll}
        style={{ visibility: loaded ? 'visible' : 'hidden' }}
      >
        {layout && loaded && (
          <div
            ref={contentRef}
            className="reader-content"
            style={{
              width: layout.contentW,
              height: layout.contentH,
              marginLeft: Math.max(0, (containerW - layout.contentW) / 2),
            }}
          >
            {loaded.sizes.slice(range[0], range[1] + 1).map((size, i) => {
              const index = range[0] + i;
              return (
                <PdfPage
                  key={index}
                  doc={loaded.doc}
                  index={index}
                  size={size}
                  scale={layout.scale}
                  top={layout.tops[index] * layout.scale}
                  left={((layout.maxW + 2 * MARGIN - size.width) / 2) * layout.scale}
                  ink={loaded.ink}
                  pen={PEN}
                  fingerDraw={fingerDraw}
                  suspended={pinching}
                  hiddenVersion={hiddenVersion}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** Esconde do pdf.js as anotações do app: o app as desenha por cima, editáveis. */
function hideAppAnnotations(doc: PDFDocumentProxy, refs: string[]) {
  for (const ref of refs) doc.annotationStorage.setValue(ref, { noView: true });
}

function StatusBadge({ status }: { status: SaveStatus }) {
  switch (status.kind) {
    case 'idle':
      return null;
    case 'local':
      return <span className="status">Salvo no iPad</span>;
    case 'sending':
      return <span className="status">Enviando…</span>;
    case 'sent':
      return <span className="status ok">No Drive</span>;
    case 'conflict':
      return (
        <span className="status warn" title={`O PDF mudou no Drive. Suas anotações foram para "${status.name}".`}>
          Conflito: cópia criada
        </span>
      );
    case 'error':
      return (
        <span className="status error" title={status.message}>
          {status.needsLogin ? 'Entrar para enviar' : 'Envio pendente'}
        </span>
      );
  }
}

function GoToPage({
  count,
  current,
  onGo,
  onCancel,
}: {
  count: number;
  current: number;
  onGo: (index: number) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(String(current + 1));
  return (
    <form
      className="goto"
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(value);
        if (Number.isFinite(n)) onGo(Math.round(n) - 1);
      }}
    >
      <label>
        Ir para a página
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={count}
          value={value}
          autoFocus
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <span className="muted">de {count}</span>
      <button type="submit" className="text-button strong">
        Ir
      </button>
      <button type="button" className="text-button" onClick={onCancel}>
        Cancelar
      </button>
    </form>
  );
}
