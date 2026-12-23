/**
 * Leitor: rolagem contínua, zoom com pinça, caneta e salvamento.
 *
 * Layout: tudo (páginas, margens, espaços) é medido em pontos do PDF e multiplicado
 * pela escala atual. Assim o zoom é proporcional e a pinça fica precisa.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';

import type { LibraryEntry } from '../repo/libraryRepository';
import type { Services } from '../services';
import { useBackStep } from '../backGesture';
import { threadOf, updateSettings, useSettings } from '../settings/settings';
import type { OpenTab } from '../tabs';
import type { ViewState } from '../storage/localStore';
import type { FlushResult } from '../sync/saveService';
import type { Bounds } from '../annotations/model';
import { asPaper, PAPER_KEY } from '../notebook/paper';
import { Icon } from '../ui/Icon';
import { Menu, type Anchor } from '../ui/Popover';
import { activity } from './activity';
import { stepHistory, watchHistory } from './history';
import { useMenuPassThrough } from './menuPass';
import { TAP_REST_MS } from './taps';
import { PageThumbs } from './PageThumbs';
import { PdfPage, type PageRole, type ToolContext } from './PdfPage';
import { PerfOverlay } from './PerfOverlay';
import { alignToScreen } from './pageLayers';
import { keepCenter, pageAt, pageShown, type Layout, type View } from './place';
import { GoToPage, ReaderFooter, ReaderTopBar } from './ReaderChrome';
import { ShareSheet } from './ShareSheet';
import { OpenOther, TabStrip } from './TabStrip';
import { useAwake } from './useAwake';
import { bank, useDocumentSession } from './useDocumentSession';
import { usePageMarks } from './usePageMarks';
import { MAX_ZOOM, MIN_ZOOM, usePinchZoom } from './usePinchZoom';
import './viewer.css';

const MARGIN = 10; // pontos
const GAP = 10; // pontos
/** Espaço do botão de nova folha, no fim de um caderno (pixels). */
const ADD_SPACE = 84;
/** Quanto rolar para trás (pixels) para valer como mudança de sentido. */
const TURN = 60;
/** Tempo do aviso de PDF protegido. */
const NOTE_MS = 7000;
/** O rodapé some depois deste tempo sem rolar nem mexer no zoom. */
const FOOTER_MS = 2000;
/** Tempo do botão de voltar ao lugar de antes de um salto. */
const JUMP_MS = 8000;
/** Espera máxima pela última posição de leitura, com o PDF já pronto. */
const VIEW_WAIT_MS = 4000;

/** Páginas montadas (from..to), quais estão à vista (first..last) e para onde a leitura anda. */
type Range = { from: number; to: number; first: number; last: number; forward: boolean };

const rangeAt = (page: number): Range => ({ from: Math.max(0, page - 1), to: page + 1, first: page, last: page, forward: true });

/** PDFs abertos que são cadernos. */
const notebooks = new WeakSet<object>();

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
  /** Sair para o início da biblioteca, e não para a pasta de onde veio. */
  onHome: (lastSave: Promise<FlushResult | null>) => void;
  onSettings: () => void;
  /** Todos os PDFs abertos, este inclusive. */
  tabs: OpenTab[];
  /** Ir para outro PDF ou fechar uma aba. Sair deste também salva e envia. */
  onSwitch: (tab: OpenTab, lastSave: Promise<FlushResult | null>) => void;
  onCloseTab: (id: string, lastSave?: Promise<FlushResult | null>) => void;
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

/** Volta a um lugar guardado (o zoom dele já está em vigor). */
function scrollToView(el: HTMLElement, view: ViewState, layout: Layout, sizes: { height: number }[]) {
  const page = clamp(view.page, 0, sizes.length - 1);
  el.scrollTop = (layout.tops[page] + view.offsetInPage * sizes[page].height) * layout.scale;
  el.scrollLeft = (view.offsetX ?? 0) * layout.contentW;
}

/** O painel de páginas continua como estava ao trocar de aba. */
let thumbsLeftOpen = false;

export function ReaderScreen({ entry, services, onBack, onHome, onSettings, tabs, onSwitch, onCloseTab }: Props) {
  const { store } = services;
  const settings = useSettings();
  const narrow = useNarrow();
  const fingerDraw = settings.fingerDraws;
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [thumbsOpen, setThumbsOpen] = useState(thumbsLeftOpen);
  useEffect(() => void (thumbsLeftOpen = thumbsOpen), [thumbsOpen]);
  /** Aba que ficou aberta por trás: o lugar dela já é conhecido e ela aparece inteira de primeira. */
  const [back] = useState(() => {
    const open = bank.peek(entry.id)?.getState().loaded;
    const view = open && store.knownView(entry.id);
    return view ? { doc: open.doc, view: { ...view, page: clamp(view.page, 0, open.sizes.length - 1) } } : null;
  });
  const [zoom, setZoom] = useState(() => (back ? clamp(back.view.zoom, MIN_ZOOM, MAX_ZOOM) : 1));
  const [containerW, setContainerW] = useState(0);
  const [range, setRange] = useState<Range>(() => rangeAt(back?.view.page ?? 0));
  const [currentPage, setCurrentPage] = useState(back?.view.page ?? 0);
  /** Tela cheia: só as páginas. */
  const [immersive, setImmersive] = useState(false);
  const [noteDone, setNoteDone] = useState(false);
  const [gotoOpen, setGotoOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  /** É um caderno: dá para acrescentar folhas no fim. */
  const [notebook, setNotebook] = useState(() => !!back && notebooks.has(back.doc));
  const [adding, setAdding] = useState(false);
  const [addFailed, setAddFailed] = useState(false);
  const { marked, toggle: toggleMark } = usePageMarks(store, entry.id);
  /** A última página marcada com um toque: só nela a fita cai. */
  const [dropped, setDropped] = useState(-1);
  /** Lugar de antes de um salto, enquanto o botão de voltar aparece. */
  const [jump, setJump] = useState<ViewState | null>(null);
  /** PDF cuja última posição já foi lida: antes disso, nada aparece (evita pular da página 1). */
  const [positioned, setPositioned] = useState<unknown>(back?.doc ?? null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const furthest = useRef(back?.view.furthestPage ?? back?.view.page ?? 0);
  const pendingScroll = useRef<{ left: number; top: number } | null>(null);
  const afterZoom = useRef<(() => void) | null>(null);
  /** Altura da barra, que cobre o topo da área de rolagem. */
  const barH = useRef(0);
  const viewH = useRef(0);
  /** Rolagem e layout em vigor, para manter o lugar quando o tamanho das páginas muda. */
  const lastTop = useRef(0);
  const placed = useRef<{ doc: unknown; layout: Layout } | null>(null);
  const lastView = useRef<View | null>(null);
  /** Onde o último salto parou. */
  const landed = useRef<{ top: number; zoom: number } | null>(null);
  const travel = useRef({ forward: true, turn: 0 });
  /** Folha recém-criada, para a tela ir até ela. */
  const landOn = useRef<number | null>(null);
  const writeViewRef = useRef<() => Promise<void>>(async () => undefined);

  const { loaded, loadError, status, hiddenVersion, hiddenPages, readOnly, saveAndUpload, addSheet, copy } = useDocumentSession(entry.id, entry.size ?? 0, services, () => writeViewRef.current());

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

  // A barra mudou de lugar e o respiro do topo também: o texto fica parado sob os olhos.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const pad = parseFloat(getComputedStyle(el).paddingTop) || 0;
    const delta = pad - barH.current;
    barH.current = pad;
    if (delta && el.scrollTop > 0) el.scrollTop = Math.max(0, el.scrollTop + delta);
  }, [settings.toolbarDock]);

  const doc = loaded?.doc;
  const sizes = loaded?.sizes;
  useEffect(() => {
    let alive = true;
    void doc?.getMetadata().then(
      ({ info }) => {
        const is = asPaper((info as { Custom?: Map<string, unknown> }).Custom?.get(PAPER_KEY)) !== null;
        if (is) notebooks.add(doc);
        if (alive) setNotebook(is);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [doc]);
  const canAdd = notebook && !readOnly;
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
    return { scale, tops, maxW, contentW: (maxW + 2 * MARGIN) * scale, contentH: (y - GAP + MARGIN) * scale + (canAdd ? ADD_SPACE : 0) };
  }, [sizes, doc, positioned, containerW, zoom, canAdd]);

  /*
   * O conteúdo começa logo abaixo da barra (respiro de barH), então scrollTop é também a
   * posição, no conteúdo, do que está rente à barra. A tela mostra ainda barH acima disso.
   */
  // Quais páginas estão perto da tela (só elas ficam renderizadas).
  const updateRange = useCallback(() => {
    const el = scrollRef.current;
    // Tela já com outra largura (girou): espera as páginas acompanharem.
    if (!el || !layout || !sizes || el.clientWidth !== containerW) return;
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
    lastView.current = { left: el.scrollLeft, top: scroll, w: containerW, h: viewH.current, pad: barH.current };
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
    setCurrentPage(pageShown(layout, scroll, viewH.current));
  }, [layout, sizes, containerW]);

  // Última posição de leitura: busca antes de mostrar as páginas.
  const restoreTo = useRef<ViewState | null>(back?.view ?? null);
  useEffect(() => {
    if (!doc || doc === back?.doc) return;
    let alive = true;
    const show = (saved?: ViewState) => {
      if (!alive) return;
      alive = false;
      const to = landOn.current;
      landOn.current = null;
      const view = saved && to !== null ? { ...saved, page: to, offsetInPage: -0.01 } : saved;
      if (view) {
        furthest.current = Math.max(furthest.current, view.furthestPage ?? view.page);
        restoreTo.current = view;
        setZoom(clamp(view.zoom, MIN_ZOOM, MAX_ZOOM));
        // Já monta as páginas certas, sem começar pelas primeiras.
        setRange(rangeAt(clamp(view.page, 0, doc.numPages - 1)));
      }
      setPositioned(doc);
    };
    // O banco pode estar ocupado (gravando um PDF grande): não segura a leitura para sempre.
    const late = window.setTimeout(show, VIEW_WAIT_MS);
    store.getView(entry.id).then(show, () => show());
    return () => {
      alive = false;
      window.clearTimeout(late);
    };
  }, [doc, entry.id, store, back]);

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
      scrollToView(el, view, layout, sizes);
    } else if (ps) {
      el.scrollLeft = ps.left;
      el.scrollTop = ps.top;
    } else if (before && before.layout !== layout && before.doc === doc) {
      // Girou o iPad, abriu o painel ou o tamanho real de uma página chegou: fica no mesmo lugar.
      const was = lastView.current;
      if (was && zoom > 1.02) {
        // Com zoom, o que se olha está no meio da tela.
        const at = keepCenter(before.layout, was, layout, { w: el.clientWidth, h: el.clientHeight, pad: barH.current });
        el.scrollLeft = at.left;
        el.scrollTop = at.top;
      } else {
        const at = lastTop.current / before.layout.scale;
        const page = pageAt(before.layout.tops, at);
        el.scrollTop = (layout.tops[page] + (at - before.layout.tops[page])) * layout.scale;
      }
    }
    updateRange();
  }, [layout, sizes, doc, zoom, updateRange]);

  // Guardar posição de leitura (com atraso, para não gravar a cada pixel).
  const viewTimer = useRef<number | undefined>(undefined);
  const viewNow = (): ViewState | null => {
    const el = scrollRef.current;
    if (!el || !layout || !loaded) return null;
    // A página do rodapé. A tela costuma começar um pouco antes dela: o desvio fica negativo.
    const page = pageShown(layout, el.scrollTop, el.clientHeight);
    return {
      page,
      zoom,
      offsetInPage: (el.scrollTop / layout.scale - layout.tops[page]) / loaded.sizes[page].height,
      offsetX: el.scrollLeft / layout.contentW,
      updatedAt: Date.now(),
      pageCount: loaded.sizes.length,
    };
  };
  const writeView = async () => {
    const view = viewNow();
    if (!view) return;
    furthest.current = Math.max(furthest.current, view.page);
    await store.setView(entry.id, { ...view, furthestPage: furthest.current });
  };
  useEffect(() => {
    writeViewRef.current = writeView;
  });
  const scheduleView = useCallback(() => {
    window.clearTimeout(viewTimer.current);
    viewTimer.current = window.setTimeout(() => void writeViewRef.current(), 400);
  }, []);
  const footerRef = useRef<HTMLDivElement>(null);
  const footerTimer = useRef(0);
  /** Direto no elemento: rolar não redesenha a tela. */
  const wakeFooter = useCallback(() => {
    footerRef.current?.classList.add('awake');
    window.clearTimeout(footerTimer.current);
    footerTimer.current = window.setTimeout(() => footerRef.current?.classList.remove('awake'), FOOTER_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(footerTimer.current), []);
  useEffect(() => {
    if (layout && !immersive) wakeFooter();
  }, [layout, immersive, wakeFooter]);
  const onScroll = () => {
    wakeFooter();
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
    onUndo: () => loaded && stepHistory(loaded.ink, 'undo'),
    onRedo: () => loaded && stepHistory(loaded.ink, 'redo'),
  });
  useMenuPassThrough();
  useAwake();

  // Desfazer ou refazer algo fora da vista: a tela vai até lá.
  const showChange = async (index: number, area: Bounds) => {
    if (!doc) return;
    const vp = (await doc.getPage(index + 1)).getViewport({ scale: 1 });
    const el = scrollRef.current;
    if (!el || !layout || !sizes) return;
    const [x0, y0] = vp.convertToViewportPoint(area[0], area[1]) as [number, number];
    const [x1, y1] = vp.convertToViewportPoint(area[2], area[3]) as [number, number];
    const { scale } = layout;
    const top = (layout.tops[index] + Math.min(y0, y1)) * scale;
    const bottom = (layout.tops[index] + Math.max(y0, y1)) * scale;
    const viewBottom = el.scrollTop + el.clientHeight - barH.current;
    if (bottom < el.scrollTop || top > viewBottom) el.scrollTop = Math.max(0, top - el.clientHeight / 3);
    const inset = ((layout.maxW + 2 * MARGIN - sizes[index].width) / 2) * scale;
    const left = inset + Math.min(x0, x1) * scale;
    const right = inset + Math.max(x0, x1) * scale;
    if (layout.contentW > el.clientWidth && (right < el.scrollLeft || left > el.scrollLeft + el.clientWidth)) {
      el.scrollLeft = Math.max(0, (left + right - el.clientWidth) / 2);
    }
  };
  const showChangeRef = useRef(showChange);
  useEffect(() => {
    showChangeRef.current = showChange;
  });
  const ink = loaded?.ink;
  const pages = sizes?.length ?? 0;
  useEffect(() => (ink ? watchHistory(ink, pages, (page, area) => void showChangeRef.current(page, area)) : undefined), [ink, pages]);

  // O botão de voltar some sozinho.
  useEffect(() => {
    if (!jump) return;
    const timer = window.setTimeout(() => setJump(null), JUMP_MS);
    return () => window.clearTimeout(timer);
  }, [jump]);
  const jumpBack = () => {
    const el = scrollRef.current;
    if (!jump || !el || !layout || !sizes) return;
    setJump(null);
    if (jump.zoom === zoom) return scrollToView(el, jump, layout, sizes);
    restoreTo.current = jump;
    setZoom(jump.zoom);
  };

  // Aviso de PDF protegido: aparece ao abrir e some sozinho.
  useEffect(() => {
    if (!readOnly) return;
    const timer = window.setTimeout(() => setNoteDone(true), NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [readOnly]);

  /** Antes de sair deste PDF: guarda o lugar, salva e envia. */
  const leave = () => {
    activity.interrupt();
    void writeView();
    return saveAndUpload();
  };
  const goBack = () => onBack(leave());
  const goHome = () => onHome(leave());
  const switchTo = (tab: OpenTab) => onSwitch(tab, leave());
  const closeTab = (id: string) => {
    bank.forget(id);
    onCloseTab(id, id === entry.id ? leave() : undefined);
  };
  const here = tabs.find((t) => t.entry.id === entry.id);
  // A mão que escreve perto da borda também desliza: logo depois da caneta, não sai do PDF.
  useBackStep(() => activity.sinceWriting() > TAP_REST_MS && goBack());

  const goToPage = (n: number) => {
    const el = scrollRef.current;
    if (!el || !layout || !loaded) return;
    const page = clamp(n, 0, loaded.sizes.length - 1);
    const from = viewNow();
    const topBefore = el.scrollTop;
    el.scrollTop = (layout.tops[page] - MARGIN / 2) * layout.scale;
    setGotoOpen(false);
    // Vários saltos seguidos, sem ler no meio: vale o lugar de onde a leitura saiu.
    const passing = from && landed.current?.top === topBefore && landed.current.zoom === zoom;
    landed.current = { top: el.scrollTop, zoom };
    if (from && from.page !== page) setJump((old) => (old && passing ? { ...old } : from));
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
    pendingScroll.current = { left: clamp(cx * k + ml2 - el.clientWidth / 2, 0, Math.max(0, layout.contentW * k - el.clientWidth)), top: Math.max(0, cy * k + barH.current - el.clientHeight / 2) };
    setZoom(next);
  };

  const tool = settings.tool;
  const preset = tool === 'eraser' ? null : settings.presets[tool];
  const ctx: ToolContext = useMemo(
    () => ({ tool, preset, settings, fingerDraw, readOnly: !!readOnly }),
    [tool, preset, settings, fingerDraw, readOnly],
  );

  const pageCount = loaded?.sizes.length ?? 0;

  const addPage = async () => {
    if (adding) return;
    setAdding(true);
    setAddFailed(false);
    landOn.current = pageCount;
    try {
      await addSheet();
    } catch (err) {
      console.error('Falha ao acrescentar a folha', err);
      landOn.current = null;
      setAddFailed(true);
    }
    setAdding(false);
  };
  const syncNow = () => {
    const { online, connected } = services.sync.getState();
    void (online && !connected ? services.sync.connect() : services.sync.syncNow());
  };
  const isMarked = marked.includes(currentPage);
  const markPage = () => {
    setDropped(currentPage);
    toggleMark(currentPage);
  };

  return (
    <div className={['reader', narrow && 'narrow', immersive && 'immersive', settings.nightPaper && 'night'].filter(Boolean).join(' ')} style={{ '--thread': threadOf(settings, entry.parentId) } as CSSProperties}>
      <ReaderTopBar
        narrow={narrow}
        settings={settings}
        ink={loaded?.ink}
        status={status}
        readOnly={!!readOnly}
        sync={services.sync}
        onBack={goBack}
        onHome={goHome}
        onMenu={setMenu}
        marked={isMarked}
        onMark={markPage}
        onShare={() => setSharing(true)}
      >
        <TabStrip tabs={tabs} narrow={narrow} currentId={entry.id} onSwitch={switchTo} onCloseTab={closeTab} />
        {here && <OpenOther services={services} current={here} tabs={tabs} onSwitch={switchTo} onLibrary={goBack} />}
      </ReaderTopBar>

      {gotoOpen && <GoToPage count={pageCount} current={currentPage} onGo={goToPage} onCancel={() => setGotoOpen(false)} />}

      <div className="editor-body">
        {thumbsOpen && loaded && <PageThumbs doc={loaded.doc} sizes={loaded.sizes} ink={loaded.ink} hiddenVersion={hiddenVersion} hiddenPages={hiddenPages} current={currentPage} marked={marked} onGo={goToPage} />}

        <div className="desk">
          {loadError ? (
            <div className="center-message" data-failed="">
              <p>Não foi possível abrir este PDF.</p>
              <p className="muted">{loadError}</p>
            </div>
          ) : !layout ? (
            <div className="center-message opening">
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
                      hiddenVersion={hiddenVersion * 2 + (hiddenPages.has(index) ? 1 : 0)}
                      role={roleOf(index, range)}
                      night={settings.nightPaper}
                      ribbon={!marked.includes(index) ? undefined : index === dropped ? 'drop' : 'still'}
                    />
                  );
                })}
                {canAdd && (
                  <button className="add-page" onClick={() => void addPage()} disabled={adding} style={{ left: layout.contentW / 2 }}>
                    <Icon name="plus" size={20} />
                    {adding ? 'Acrescentando…' : addFailed ? 'Não deu. Tentar de novo' : 'Nova página'}
                  </button>
                )}
              </div>
            )}
          </div>

          {settings.showStats && <PerfOverlay />}
          {readOnly && !noteDone && (
            <p className="reader-note" role="status">
              {readOnly}
            </p>
          )}

          {jump && jump.page !== currentPage && (
            <button className="jump-back" onClick={jumpBack}>
              <Icon name="chevron-left" size={18} />
              Voltar à {jump.page + 1}
            </button>
          )}

          {loaded && (
            <ReaderFooter
              ref={footerRef}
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
            ...(narrow
              ? [
                  { label: 'Marcar esta página', icon: 'bookmark', checked: isMarked, onSelect: markPage, disabled: !pageCount },
                  { label: 'Compartilhar', icon: 'share', onSelect: () => setSharing(true), disabled: !pageCount },
                ]
              : []),
            { label: 'Painel de páginas', icon: 'panel', checked: thumbsOpen, onSelect: () => setThumbsOpen((v) => !v) },
            { label: 'Papel noturno', icon: 'moon', checked: settings.nightPaper, onSelect: () => updateSettings((s) => ({ nightPaper: !s.nightPaper })) },
            { label: 'Desenhar com o dedo', icon: 'hand', checked: fingerDraw, onSelect: () => updateSettings({ fingerDraws: !fingerDraw }) },
            'divider',
            { label: 'Sincronizar agora', icon: 'refresh', onSelect: syncNow },
            { label: 'Ajustes', icon: 'settings', onSelect: onSettings },
          ]}
        />
      )}
      {sharing && <ShareSheet name={entry.name} page={currentPage} pageCount={pageCount} copy={copy} onClose={() => setSharing(false)} />}
    </div>
  );
}
