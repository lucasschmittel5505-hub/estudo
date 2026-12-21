/**
 * Leitor: rolagem contínua, zoom com pinça, caneta e salvamento.
 *
 * Layout: tudo (páginas, margens, espaços) é medido em pontos do PDF e multiplicado
 * pela escala atual. Assim o zoom é proporcional e a pinça fica precisa.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { AuthError } from '../auth/googleAuth';
import { AUTOSAVE_MS, UPLOAD_IDLE_MS } from '../config';
import type { LibraryEntry } from '../repo/libraryRepository';
import type { Services } from '../services';
import type { ViewState } from '../storage/localStore';
import type { FlushResult, SaveTarget } from '../sync/saveService';
import { Icon } from '../ui/Icon';
import { anchorOf, Menu, type Anchor } from '../ui/Popover';
import { DocumentStore, type Changes } from '../annotations/documentStore';
import { updateSettings, useSettings } from '../settings/settings';
import { extractInWorker } from '../workers/pdfWorkerClient';
import { PageThumbs } from './PageThumbs';
import { PerfOverlay } from './PerfOverlay';
import { PdfPage, type ToolContext } from './PdfPage';
import { loadPdf, readPageSizes, type PageSize, type PDFDocumentProxy } from './pdfjs';
import { Toolbar } from './Toolbar';

const MARGIN = 10; // pontos
const GAP = 10; // pontos
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 6;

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
  /** Pastas até o PDF, para mostrar embaixo do nome. */
  path: string[];
  /** Sair do PDF. Conta como "fechar": salva e envia. */
  onBack: (lastSave: Promise<FlushResult | null>) => void;
  onSettings: () => void;
};

const narrowQuery = window.matchMedia('(max-width: 700px)');
const useNarrow = () =>
  useSyncExternalStore(
    (fn) => {
      narrowQuery.addEventListener('change', fn);
      return () => narrowQuery.removeEventListener('change', fn);
    },
    () => narrowQuery.matches,
  );

type Loaded = { doc: PDFDocumentProxy; sizes: PageSize[]; ink: DocumentStore };

let lastRevision = 0;
/** Número sempre crescente, para o salvamento saber se algo mudou durante um envio. */
const nextRevision = () => (lastRevision = Math.max(Date.now(), lastRevision + 1));

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function ReaderScreen({ entry, services, path, onBack, onSettings }: Props) {
  const { repo, store, saver } = services;
  const settings = useSettings();
  const narrow = useNarrow();
  const fingerDraw = settings.fingerDraws;
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [thumbsOpen, setThumbsOpen] = useState(false);
  /** Sobe para reabrir o PDF (quando chegou versão nova do Drive). */
  const [reloadKey, setReloadKey] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [containerW, setContainerW] = useState(0);
  const [range, setRange] = useState<[number, number]>([0, 2]);
  const [currentPage, setCurrentPage] = useState(0);
  const [pinching, setPinching] = useState(false);
  const [status, setStatus] = useState<SaveStatus>({ kind: 'idle' });
  const [gotoOpen, setGotoOpen] = useState(false);
  const [, forceRender] = useState(0);
  const [hiddenVersion, setHiddenVersion] = useState(0);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const target = useRef<SaveTarget | null>(null);
  /** Versão do Drive que está aberta na tela. */
  const remoteVersion = useRef('');
  const savedRevision = useRef(0);
  const furthest = useRef(0);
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
  }, [entry.id, repo, store, reloadKey]);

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
      furthest.current = view.furthestPage ?? view.page;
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
  const writeView = async () => {
    const el = scrollRef.current;
    if (!el || !layout || !loaded) return;
    const top = el.scrollTop / layout.scale;
    let page = 0;
    while (page < layout.tops.length - 1 && layout.tops[page + 1] <= top) page++;
    const offsetInPage = clamp((top - layout.tops[page]) / loaded.sizes[page].height, 0, 1);
    furthest.current = Math.max(furthest.current, page);
    await store.setView(entry.id, {
      page,
      zoom,
      offsetInPage,
      updatedAt: Date.now(),
      pageCount: loaded.sizes.length,
      furthestPage: furthest.current,
    });
  };
  const writeViewRef = useRef(writeView);
  useEffect(() => {
    writeViewRef.current = writeView;
  });
  const onScroll = () => {
    updateRange();
    window.clearTimeout(viewTimer.current);
    viewTimer.current = window.setTimeout(() => void writeView(), 400);
  };

  const gestureOpts = useMemo(
    () => ({
      undo: settings.twoFingerUndo,
      redo: settings.threeFingerRedo,
      onUndo: () => loaded?.ink.undo(),
      onRedo: () => loaded?.ink.redo(),
    }),
    [settings.twoFingerUndo, settings.threeFingerRedo, loaded],
  );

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
    // Toque rápido com dois dedos (desfazer) ou três (refazer).
    let tap: { start: number; count: number; x: number; y: number; moved: boolean } | null = null;
    const center = (ts: Touch[]) => ({
      x: ts.reduce((s, t) => s + t.clientX, 0) / ts.length,
      y: ts.reduce((s, t) => s + t.clientY, 0) / ts.length,
    });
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
      if (!touches.some(isStylus)) {
        const c = center(touches);
        if (!tap || touches.length === 1) tap = { start: performance.now(), count: touches.length, x: c.x, y: c.y, moved: false };
        else tap.count = Math.max(tap.count, touches.length);
      }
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
      if (tap && !tap.moved) {
        const c = center(touches);
        if (Math.hypot(c.x - tap.x, c.y - tap.y) > 14) tap.moved = true;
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
      if (e.touches.length === 0 && tap) {
        const t = tap;
        tap = null;
        const still = !t.moved && (!pinch || Math.abs(pinch.k - 1) < 0.04);
        if (still && performance.now() - t.start < 320) {
          if (t.count === 2 && gestureOpts.undo) gestureOpts.onUndo();
          if (t.count === 3 && gestureOpts.redo) gestureOpts.onRedo();
        }
      }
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
  }, [layout, zoom, fingerDraw, gestureOpts]);

  // Atualiza os botões de desfazer/refazer quando os traços mudam.
  useEffect(() => loaded?.ink.subscribe(() => forceRender((n) => n + 1)), [loaded]);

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
    await writeViewRef.current();
    restored.current = false;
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

  const goBack = () => onBack(saveAndUpload());

  const goToPage = (n: number) => {
    const el = scrollRef.current;
    if (!el || !layout || !loaded) return;
    const page = clamp(n, 0, loaded.sizes.length - 1);
    el.scrollTop = (layout.tops[page] - MARGIN / 2) * layout.scale;
    setGotoOpen(false);
  };

  const zoomBy = (f: number) => {
    const el = scrollRef.current;
    if (!el || !layout) return;
    const next = clamp(zoom * f, MIN_ZOOM, MAX_ZOOM);
    const k = next / zoom;
    if (Math.abs(k - 1) < 0.001) return;
    const ml = Math.max(0, (el.clientWidth - layout.contentW) / 2);
    const cx = el.scrollLeft + el.clientWidth / 2 - ml;
    const cy = el.scrollTop + el.clientHeight / 2;
    const ml2 = Math.max(0, (el.clientWidth - layout.contentW * k) / 2);
    pendingScroll.current = { left: Math.max(0, cx * k + ml2 - el.clientWidth / 2), top: Math.max(0, cy * k - el.clientHeight / 2) };
    setZoom(next);
  };

  const tool = settings.tool;
  const preset = tool === 'eraser' ? null : settings.presets[tool];
  const ctx: ToolContext = useMemo(() => ({ tool, preset, settings, fingerDraw }), [tool, preset, settings, fingerDraw]);

  const ink = loaded?.ink;
  const pageCount = loaded?.sizes.length ?? 0;
  const name = entry.name.replace(/\.pdf$/i, '');

  return (
    <div className={narrow ? 'reader narrow' : 'reader'}>
      <header className="editor-bar">
        <div className="editor-left">
          <button className="icon-button" onClick={goBack} aria-label="Voltar para a biblioteca">
            <Icon name="chevron-left" size={24} />
          </button>
          <button
            className={thumbsOpen ? 'icon-button on' : 'icon-button'}
            onClick={() => setThumbsOpen((v) => !v)}
            aria-pressed={thumbsOpen}
            aria-label="Painel de páginas"
            title="Painel de páginas"
            disabled={!loaded}
          >
            <Icon name="panel" size={20} />
          </button>
          <div className="editor-name">
            <span className="editor-title" title={entry.name}>
              {name}
            </span>
            {path.length > 0 && <span className="editor-path">{path.join(' / ')}</span>}
          </div>
        </div>

        {!narrow && <Toolbar settings={settings} />}

        <div className="editor-right">
          <button className="icon-button" onClick={() => ink?.undo()} disabled={!ink?.canUndo()} aria-label="Desfazer" title="Desfazer">
            <Icon name="undo" size={20} />
          </button>
          <button className="icon-button" onClick={() => ink?.redo()} disabled={!ink?.canRedo()} aria-label="Refazer" title="Refazer">
            <Icon name="redo" size={20} />
          </button>
          <StatusBadge status={status} />
          <button className="icon-button" onClick={(e) => setMenu(anchorOf(e.currentTarget))} aria-label="Mais opções">
            <Icon name="dots" size={20} />
          </button>
        </div>
      </header>

      {narrow && (
        <div className="editor-tools">
          <Toolbar settings={settings} />
        </div>
      )}

      {gotoOpen && <GoToPage count={pageCount} current={currentPage} onGo={goToPage} onCancel={() => setGotoOpen(false)} />}

      <div className="editor-body">
        {thumbsOpen && loaded && <PageThumbs doc={loaded.doc} sizes={loaded.sizes} current={currentPage} onGo={goToPage} />}

        <div className="desk">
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
                      ctx={ctx}
                      suspended={pinching}
                      hiddenVersion={hiddenVersion}
                      priority={index === currentPage}
                    />
                  );
                })}
              </div>
            )}
          </div>

          {settings.showStats && <PerfOverlay />}

          {loaded && (
            <div className="desk-footer">
              <button className="page-indicator" onClick={() => setGotoOpen((v) => !v)} aria-label="Ir para a página">
                {currentPage + 1} de {pageCount}
              </button>
              <div className="zoom-pill" role="group" aria-label="Zoom">
                <button onClick={() => zoomBy(1 / 1.25)} aria-label="Diminuir zoom">
                  <Icon name="minus" size={15} />
                </button>
                <button className="zoom-value" onClick={() => zoomBy(1 / zoom)} aria-label="Ajustar à largura">
                  {Math.round(zoom * 100)}%
                </button>
                <button onClick={() => zoomBy(1.25)} aria-label="Aumentar zoom">
                  <Icon name="plus" size={15} />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {menu && (
        <Menu
          anchor={menu}
          onClose={() => setMenu(null)}
          items={[
            { label: 'Ir para a página…', icon: 'page', onSelect: () => setGotoOpen(true), disabled: !pageCount },
            { label: 'Painel de páginas', icon: 'panel', checked: thumbsOpen, onSelect: () => setThumbsOpen((v) => !v) },
            { label: 'Desenhar com o dedo', icon: 'hand', checked: fingerDraw, onSelect: () => updateSettings({ fingerDraws: !fingerDraw }) },
            'divider',
            { label: 'Enviar ao Drive agora', icon: 'cloud-up', onSelect: () => void saveAndUpload() },
            { label: 'Buscar versão mais nova', icon: 'refresh', onSelect: () => void catchUp() },
            { label: 'Ajustes', icon: 'settings', onSelect: onSettings },
          ]}
        />
      )}
    </div>
  );
}

/** Esconde do pdf.js as anotações do app: o app as desenha por cima, editáveis. */
function hideAppAnnotations(doc: PDFDocumentProxy, refs: string[]) {
  for (const ref of refs) doc.annotationStorage.setValue(ref, { noView: true });
}

function StatusBadge({ status }: { status: SaveStatus }) {
  const [label, icon, cls, title]: [string, string, string, string?] = (() => {
    switch (status.kind) {
      case 'idle':
        return ['Salvo', 'check', 'ok'];
      case 'local':
        return ['Salvo aqui', 'check', '', 'Salvo neste aparelho. Vai para o Drive em instantes.'];
      case 'sending':
        return ['Enviando…', 'cloud-up', ''];
      case 'sent':
        return ['Salvo no Drive', 'check', 'ok'];
      case 'conflict':
        return ['Conflito: cópia criada', 'alert', 'warn', `O PDF mudou no Drive. Suas anotações foram para “${status.name}”.`];
      case 'error':
        if (status.needsLogin) return ['Entrar para enviar', 'alert', 'error', status.message];
        return [navigator.onLine ? 'Envio pendente' : 'Aguardando internet', 'cloud', 'warn', status.message];
    }
  })();
  return (
    <span className={`status ${cls}`} title={title} role="status">
      <Icon name={icon} size={15} />
      <span className="status-text">{label}</span>
    </span>
  );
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
