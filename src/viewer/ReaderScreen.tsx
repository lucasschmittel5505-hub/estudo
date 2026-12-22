/**
 * Leitor: rolagem contínua, zoom com pinça, caneta e salvamento.
 *
 * Layout: tudo (páginas, margens, espaços) é medido em pontos do PDF e multiplicado
 * pela escala atual. Assim o zoom é proporcional e a pinça fica precisa.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import type { LibraryEntry } from '../repo/libraryRepository';
import type { Services } from '../services';
import { updateSettings, useSettings } from '../settings/settings';
import type { ViewState } from '../storage/localStore';
import type { FlushResult } from '../sync/saveService';
import { Menu, type Anchor } from '../ui/Popover';
import { PageThumbs } from './PageThumbs';
import { PdfPage, type ToolContext } from './PdfPage';
import { PerfOverlay } from './PerfOverlay';
import { GoToPage, ReaderFooter, ReaderTopBar } from './ReaderChrome';
import { useDocumentSession } from './useDocumentSession';
import { MAX_ZOOM, MIN_ZOOM, usePinchZoom } from './usePinchZoom';

const MARGIN = 10; // pontos
const GAP = 10; // pontos

type PdfEntry = Extract<LibraryEntry, { kind: 'pdf' }>;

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

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function ReaderScreen({ entry, services, path, onBack, onSettings }: Props) {
  const { store } = services;
  const settings = useSettings();
  const narrow = useNarrow();
  const fingerDraw = settings.fingerDraws;
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [thumbsOpen, setThumbsOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [containerW, setContainerW] = useState(0);
  const [range, setRange] = useState<[number, number]>([0, 2]);
  const [currentPage, setCurrentPage] = useState(0);
  const [pinching, setPinching] = useState(false);
  const [gotoOpen, setGotoOpen] = useState(false);
  const [, forceRender] = useState(0);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const furthest = useRef(0);
  const pendingScroll = useRef<{ left: number; top: number } | null>(null);
  const afterZoom = useRef<(() => void) | null>(null);
  /** PDF cuja última posição já foi restaurada (ao reabrir, restaura de novo). */
  const restored = useRef<unknown>(null);
  const writeViewRef = useRef<() => Promise<void>>(async () => undefined);

  const { loaded, loadError, status, hiddenVersion, saveAndUpload, catchUp } = useDocumentSession(entry.id, services, () => writeViewRef.current());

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
    if (!loaded || restored.current === loaded) return;
    restored.current = loaded;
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
  usePinchZoom({ scrollRef, contentRef, pendingScroll, afterZoom, layout, zoom, setZoom, setPinching, fingerDraw, gestureOpts });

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

  const pageCount = loaded?.sizes.length ?? 0;
  const name = entry.name.replace(/\.pdf$/i, '');

  return (
    <div className={narrow ? 'reader narrow' : 'reader'}>
      <ReaderTopBar
        title={name}
        path={path}
        narrow={narrow}
        ready={!!loaded}
        settings={settings}
        ink={loaded?.ink}
        status={status}
        thumbsOpen={thumbsOpen}
        onThumbs={() => setThumbsOpen((v) => !v)}
        onBack={goBack}
        onMenu={setMenu}
      />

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
            <ReaderFooter
              currentPage={currentPage}
              pageCount={pageCount}
              zoom={zoom}
              zoomBy={zoomBy}
              onGoto={() => setGotoOpen((v) => !v)}
            />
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
