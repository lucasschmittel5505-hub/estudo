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
import { activity } from './activity';
import { PageThumbs } from './PageThumbs';
import { PdfPage, type PageRole, type ToolContext } from './PdfPage';
import { PerfOverlay } from './PerfOverlay';
import { alignToScreen } from './pageLayers';
import { GoToPage, ReaderFooter, ReaderTopBar } from './ReaderChrome';
import { useDocumentSession } from './useDocumentSession';
import { MAX_ZOOM, MIN_ZOOM, usePinchZoom } from './usePinchZoom';
import './viewer.css';

const MARGIN = 10; // pontos
const GAP = 10; // pontos
/** Quanto rolar para trás (pixels) para valer como mudança de sentido. */
const TURN = 60;
/** Tempo do aviso de PDF protegido. */
const NOTE_MS = 7000;

/** Páginas montadas (from..to), quais estão à vista (first..last) e para onde a leitura anda. */
type Range = { from: number; to: number; first: number; last: number; forward: boolean };

const roleOf = (i: number, r: Range): PageRole => {
  if (i >= r.first && i <= r.last) return 0;
  if (i < r.first - 1 || i > r.last + 1) return 3;
  return i > r.last === r.forward ? 1 : 2;
};

type PdfEntry = Extract<LibraryEntry, { kind: 'pdf' }>;

type Props = {
  entry: PdfEntry;
  services: Services;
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

type Layout = { scale: number; tops: number[]; maxW: number; contentW: number; contentH: number };

/** Última página que começa até y (busca binária: roda a cada passo da rolagem). */
function pageAt(tops: number[], y: number): number {
  let lo = 0;
  let hi = tops.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tops[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function ReaderScreen({ entry, services, onBack, onSettings }: Props) {
  const { store } = services;
  const settings = useSettings();
  const narrow = useNarrow();
  const fingerDraw = settings.fingerDraws;
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [thumbsOpen, setThumbsOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [containerW, setContainerW] = useState(0);
  const [range, setRange] = useState<Range>({ from: 0, to: 1, first: 0, last: 0, forward: true });
  const [currentPage, setCurrentPage] = useState(0);
  /** Tela cheia: só as páginas. */
  const [immersive, setImmersive] = useState(false);
  const [noteDone, setNoteDone] = useState(false);
  const [gotoOpen, setGotoOpen] = useState(false);
  /** PDF cuja última posição já foi lida: antes disso, nada aparece (evita pular da página 1). */
  const [positioned, setPositioned] = useState<unknown>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const furthest = useRef(0);
  const pendingScroll = useRef<{ left: number; top: number } | null>(null);
  const afterZoom = useRef<(() => void) | null>(null);
  /** Altura da barra, que cobre o topo da área de rolagem. */
  const barH = useRef(0);
  const viewH = useRef(0);
  /** Rolagem e layout em vigor, para manter o lugar quando o tamanho das páginas muda. */
  const lastTop = useRef(0);
  const placed = useRef<{ doc: unknown; layout: Layout } | null>(null);
  const travel = useRef({ forward: true, turn: 0 });
  const writeViewRef = useRef<() => Promise<void>>(async () => undefined);

  const { loaded, loadError, status, hiddenVersion, readOnly, saveAndUpload, catchUp } = useDocumentSession(entry.id, services, () => writeViewRef.current());

  // Tamanho disponível.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const read = () => {
      viewH.current = el.clientHeight;
      barH.current = parseFloat(getComputedStyle(el).paddingTop) || 0;
      setContainerW(el.clientWidth);
    };
    const ro = new ResizeObserver(read);
    ro.observe(el);
    read();
    return () => ro.disconnect();
  }, []);

  const doc = loaded?.doc;
  const sizes = loaded?.sizes;
  const layout: Layout | null = useMemo(() => {
    if (!sizes?.length || containerW === 0 || positioned !== doc) return null;
    const maxW = Math.max(...sizes.map((s) => s.width));
    const scale = (containerW / (maxW + 2 * MARGIN)) * zoom;
    const tops: number[] = [];
    let y = MARGIN;
    for (const s of sizes) {
      tops.push(y);
      y += s.height + GAP;
    }
    return { scale, tops, maxW, contentW: (maxW + 2 * MARGIN) * scale, contentH: (y - GAP + MARGIN) * scale };
  }, [sizes, doc, positioned, containerW, zoom]);

  /*
   * O conteúdo começa logo abaixo da barra (respiro de barH), então scrollTop é também a
   * posição, no conteúdo, do que está rente à barra. A tela mostra ainda barH acima disso.
   */
  // Quais páginas estão perto da tela (só elas ficam renderizadas).
  const updateRange = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !layout || !sizes) return;
    const { tops, scale } = layout;
    const scroll = el.scrollTop;
    const t = travel.current;
    // Sentido da leitura: muda só depois de rolar um pouco para o outro lado.
    const step = scroll - lastTop.current;
    t.turn = step > 0 === t.forward ? 0 : t.turn + Math.abs(step);
    if (t.turn > TURN) {
      t.forward = !t.forward;
      t.turn = 0;
    }
    lastTop.current = scroll;
    const viewTop = (scroll - barH.current) / scale;
    const viewBottom = viewTop + viewH.current / scale;
    let first = pageAt(tops, viewTop);
    if (first < tops.length - 1 && tops[first] + sizes[first].height < viewTop) first++;
    const last = Math.max(first, pageAt(tops, viewBottom));
    const from = Math.max(0, first - (t.forward ? 1 : 2));
    const to = Math.min(tops.length - 1, last + (t.forward ? 2 : 1));
    setRange((r) =>
      r.from === from && r.to === to && r.first === first && r.last === last && r.forward === t.forward ? r : { from, to, first, last, forward: t.forward },
    );
    setCurrentPage(pageAt(tops, scroll / scale + (viewBottom - viewTop) / 3));
  }, [layout, sizes]);

  // Última posição de leitura: busca antes de mostrar as páginas.
  const restoreTo = useRef<ViewState | null>(null);
  useEffect(() => {
    if (!doc) return;
    let alive = true;
    const show = (view?: ViewState) => {
      if (!alive) return;
      if (view) {
        furthest.current = Math.max(furthest.current, view.furthestPage ?? view.page);
        restoreTo.current = view;
        setZoom(clamp(view.zoom, MIN_ZOOM, MAX_ZOOM));
      }
      setPositioned(doc);
    };
    store.getView(entry.id).then(show, () => show());
    return () => {
      alive = false;
    };
  }, [doc, entry.id, store]);

  // Depois de cada mudança de zoom ou de tamanho: aplica a rolagem combinada.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !layout || !sizes) return;
    const before = placed.current;
    placed.current = { doc, layout };
    const view = restoreTo.current;
    const ps = pendingScroll.current;
    restoreTo.current = pendingScroll.current = null;
    afterZoom.current?.();
    afterZoom.current = null;
    if (view) {
      const page = clamp(view.page, 0, sizes.length - 1);
      el.scrollTop = (layout.tops[page] + view.offsetInPage * sizes[page].height) * layout.scale;
      el.scrollLeft = (view.offsetX ?? 0) * layout.contentW;
    } else if (ps) {
      el.scrollLeft = ps.left;
      el.scrollTop = ps.top;
    } else if (before && before.layout !== layout && before.doc === doc) {
      // Girou o iPad, abriu o painel ou o tamanho real de uma página chegou: fica no mesmo lugar.
      const at = lastTop.current / before.layout.scale;
      const page = pageAt(before.layout.tops, at);
      el.scrollTop = (layout.tops[page] + (at - before.layout.tops[page])) * layout.scale;
    }
    updateRange();
  }, [layout, sizes, doc, updateRange]);

  // Guardar posição de leitura (com atraso, para não gravar a cada pixel).
  const viewTimer = useRef<number | undefined>(undefined);
  const writeView = async () => {
    const el = scrollRef.current;
    if (!el || !layout || !loaded) return;
    const top = el.scrollTop / layout.scale;
    const page = pageAt(layout.tops, top);
    // Negativo só na margem acima da primeira página.
    const offsetInPage = clamp((top - layout.tops[page]) / loaded.sizes[page].height, -0.1, 1);
    furthest.current = Math.max(furthest.current, page);
    await store.setView(entry.id, {
      page,
      zoom,
      offsetInPage,
      offsetX: el.scrollLeft / layout.contentW,
      updatedAt: Date.now(),
      pageCount: loaded.sizes.length,
      furthestPage: furthest.current,
    });
  };
  useEffect(() => {
    writeViewRef.current = writeView;
  });
  const scheduleView = useCallback(() => {
    window.clearTimeout(viewTimer.current);
    viewTimer.current = window.setTimeout(() => void writeViewRef.current(), 400);
  }, []);
  const onScroll = () => {
    if (scrollRef.current) activity.noteScroll(scrollRef.current.scrollTop);
    updateRange();
    scheduleView();
  };
  // Ao abrir e depois de mudar o zoom ou girar, mesmo sem rolar.
  useEffect(() => {
    if (layout) scheduleView();
  }, [layout, scheduleView]);
  // Saiu do app: encerra o gesto e guarda o lugar. Na captura, roda antes de a sessão gravar.
  useEffect(() => {
    const leave = () => {
      if (document.visibilityState !== 'hidden') return;
      activity.interrupt();
      void writeViewRef.current();
    };
    const onPageHide = () => {
      activity.interrupt();
      void writeViewRef.current();
    };
    window.addEventListener('visibilitychange', leave, true);
    window.addEventListener('pagehide', onPageHide, true);
    return () => {
      window.removeEventListener('visibilitychange', leave, true);
      window.removeEventListener('pagehide', onPageHide, true);
      window.clearTimeout(viewTimer.current);
    };
  }, []);

  usePinchZoom({
    scrollRef,
    contentRef,
    pendingScroll,
    afterZoom,
    layout,
    zoom,
    setZoom,
    fingerDraw,
    readOnly: !!readOnly,
    onTap: () => setImmersive((v) => !v),
    undo: settings.twoFingerUndo,
    redo: settings.threeFingerRedo,
    onUndo: () => loaded?.ink.undo(),
    onRedo: () => loaded?.ink.redo(),
  });

  // Aviso de PDF protegido: aparece ao abrir e some sozinho.
  useEffect(() => {
    if (!readOnly) return;
    const timer = window.setTimeout(() => setNoteDone(true), NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [readOnly]);

  const goBack = () => {
    activity.interrupt();
    void writeView();
    onBack(saveAndUpload());
  };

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
    const cy = el.scrollTop + el.clientHeight / 2 - barH.current;
    const ml2 = Math.max(0, (el.clientWidth - layout.contentW * k) / 2);
    pendingScroll.current = { left: Math.max(0, cx * k + ml2 - el.clientWidth / 2), top: Math.max(0, cy * k + barH.current - el.clientHeight / 2) };
    setZoom(next);
  };

  const tool = settings.tool;
  const preset = tool === 'eraser' ? null : settings.presets[tool];
  const ctx: ToolContext = useMemo(
    () => ({ tool, preset, settings, fingerDraw, readOnly: !!readOnly }),
    [tool, preset, settings, fingerDraw, readOnly],
  );

  const pageCount = loaded?.sizes.length ?? 0;
  const name = entry.name.replace(/\.pdf$/i, '');

  return (
    <div className={['reader', narrow && 'narrow', immersive && 'immersive'].filter(Boolean).join(' ')}>
      <ReaderTopBar
        title={name}
        narrow={narrow}
        settings={settings}
        ink={loaded?.ink}
        status={status}
        onBack={goBack}
        onMenu={setMenu}
        onConnect={() => void services.sync.connect()}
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
                  marginLeft: alignToScreen(Math.max(0, (containerW - layout.contentW) / 2)),
                }}
              >
                {loaded.sizes.slice(range.from, range.to + 1).map((size, i) => {
                  const index = range.from + i;
                  return (
                    <PdfPage
                      key={index}
                      doc={loaded.doc}
                      index={index}
                      size={size}
                      scale={layout.scale}
                      top={alignToScreen(layout.tops[index] * layout.scale)}
                      left={alignToScreen(((layout.maxW + 2 * MARGIN - size.width) / 2) * layout.scale)}
                      ink={loaded.ink}
                      ctx={ctx}
                      hiddenVersion={hiddenVersion}
                      role={roleOf(index, range)}
                    />
                  );
                })}
              </div>
            )}
          </div>

          {settings.showStats && <PerfOverlay />}
          {readOnly && !noteDone && (
            <p className="reader-note" role="status">
              {readOnly}
            </p>
          )}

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
