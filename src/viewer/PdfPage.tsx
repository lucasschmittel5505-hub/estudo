/**
 * Uma página do PDF, em camadas: grifos, imagem do pdf.js (fundo transparente, por cima
 * dos grifos), traços, a camada "viva" (traço em andamento, borracha) e a ponta da caneta.
 *
 * Só o Apple Pencil (pointerType "pen") e o mouse anotam; o dedo rola e dá zoom,
 * a menos que "desenhar com o dedo" esteja ligado.
 *
 * Fluidez da caneta: cada movimento desenha só o pedacinho novo do traço na camada viva
 * (nada é redesenhado do começo), e a ponta provisória cobre o que falta até a caneta.
 * O movimento do grifo, do assentar e do apagar é só aparência: o dado muda na hora.
 * Ao levantar, o traço definitivo, igual ao que se via, entra na camada de traços.
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { DocumentStore } from '../annotations/documentStore';
import { eraseInkArea, hitByScribble, hitTest, isNearlyStraight, isScribble, snapLine } from '../annotations/geometry';
import { annotationBounds, type Annotation, type Bounds, type HighlightAnnotation, type InkAnnotation, type InkPoint, type Pt } from '../annotations/model';
import { HIGHLIGHT_ALPHA, INK_VERSION, PenShape, shapeGroups } from '../annotations/render';
import { InkSmoother, type TimedPt } from '../annotations/smoothing';
import type { Preset, Settings, ToolId } from '../settings/settings';
import { activity } from './activity';
import { drawAnnotation, drawFresh, drawPenGroups, mergeHighlights, penGroupsArea } from './canvasRender';
import { fadeLeft, HighlightFlow, type Strip } from './highlightFlow';
import { knownLook, lookOf, nightInk, nightMark, toNight, type NightLook } from './nightPaper';
import {
  capScale,
  contains,
  copyMini,
  keepMini,
  MAX_PIXELS,
  needsWindow,
  placeInPage,
  prepareLayer,
  punchHole,
  screenDensity,
  snapArea,
  visibleArea,
  windowAround,
  type Area,
} from './pageLayers';
import { bankPage, getPage, knownPage, takePage } from './pageBank';
import { fontWidths, releaseCanvas, renderPage, type PageSize, type PDFDocumentProxy, type PDFPageProxy } from './pdfjs';
import { LANDING_MS } from './restingHand';
import { drawTip, hideTip, predicted, resetTip } from './penTip';
import { enqueue, kickQueue, PRIORITY } from './renderQueue';
import { buildPageText, HighlightTracker, type PageText } from './textChars';

/** Falhas seguidas ao desenhar a página antes de avisar. */
const MAX_TRIES = 3;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
/** Sem movimento novo por este tempo, a previsão da caneta não vale mais. */
const STALE_MS = 24;
/** O risco à mão vira reta neste tempo. */
const STRAIGHTEN_MS = 120;
/** Apagar muita coisa de uma vez não esvanece (custaria mais que o efeito vale). */
const MAX_GHOSTS = 60;
/** Altura do grifo livre (em PDF sem texto, como escaneados), em pontos. */
const FREE_HIGHLIGHT = 13;
/** Segurar endireita: tempo parado, folga do tremor e menor risco que vale (pixels da tela). */
const HOLD_MS = 450;
const HOLD_SLACK = 3;
const HOLD_MIN_LENGTH = 45;
/** Página fora da tela: devolve a memória da camada viva depois disto. */
const LIVE_IDLE_MS = 2500;

export type ToolContext = {
  tool: ToolId;
  preset: Preset | null;
  settings: Settings;
  fingerDraw: boolean;
  /** PDF que não aceita anotações (protegido): a caneta não escreve. */
  readOnly: boolean;
};

/** 0: à vista; 1: a próxima no sentido da rolagem; 2: a anterior; 3: um pouco mais longe. */
export type PageRole = 0 | 1 | 2 | 3;

type Props = {
  doc: PDFDocumentProxy;
  index: number;
  size: PageSize;
  /** Pixels de tela por ponto do PDF. */
  scale: number;
  top: number;
  left: number;
  ink: DocumentStore;
  ctx: ToolContext;
  /** Muda quando anotações passam a ser escondidas do pdf.js (redesenha a página). */
  hiddenVersion: number;
  role: PageRole;
  /** Papel noturno ligado. */
  night: boolean;
  /** Página marcada: fita no canto. 'drop': acabou de ser marcada, a fita cai. */
  ribbon?: 'still' | 'drop';
};

const newId = () => crypto.randomUUID();
/** Mouse e dedo não têm pressão: usam o meio. */
const pressureOf = (e: PointerEvent) => (e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5);
const isHighlight = (a: Annotation) => a.kind === 'highlight' || (a.kind === 'ink' && a.tool === 'highlighter');
/** Faixa do grifo livre (sem texto embaixo). */
const FREE = 'free';
const union = (a: Bounds | null, b: Bounds): Bounds => (a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : b);

type PenGesture = {
  kind: 'pen';
  id: number;
  touch: boolean;
  /** Cor e espessura do começo do traço: trocar de cor no meio não muda este. */
  color: string;
  width: number;
  c2d: CanvasRenderingContext2D;
  /** Pontos em pixels da tela (css) e em pontos do PDF. */
  css: InkPoint[];
  points: InkPoint[];
  smoother: InkSmoother;
  /** O desenho do traço, o mesmo do definitivo; e a grade de pixels da camada viva. */
  shape: PenShape;
  grid: DOMMatrix;
  start: number;
  /** Último ponto bruto (em pixels da janela), para medir o passo da previsão. */
  client: Pt;
  /** Onde e desde quando a caneta está parada. */
  still: Pt;
  stillSince: number;
  holdTimer: number;
  /** Já virou reta: a ponta acompanha a caneta. */
  line: { from: Pt; to: Pt; pressure: number } | null;
  /** Virando reta: os pontos do risco e em que parte do caminho cada um está. */
  bend: { start: number; points: (InkPoint & { at: number })[] } | null;
};
type HighlightGesture = {
  kind: 'highlight';
  id: number;
  touch: boolean;
  color: string;
  from: Pt;
  to: Pt;
  tracker: HighlightTracker | null;
  /** O grifo de verdade (palavras inteiras): é o que fica gravado ao soltar. */
  rects: Bounds[];
  finals: Map<unknown, [number, number]>;
  /** O que aparece na tela enquanto isso. */
  flow: HighlightFlow;
  /** Ponto previsto (só para a prévia) e quando a caneta se mexeu por último. */
  ahead: Pt | null;
  movedAt: number;
  client: Pt;
};
/**
 * Grifo na tela com movimento próprio. id: já gravado (assentando); sem id: prévia ou
 * recolhendo; ghost: apagado, sumindo.
 */
type Flowing = { flow: Pick<HighlightFlow, 'rects' | 'step' | 'fresh'>; color: string; id: string | null; ghost?: boolean };
type EraseGesture = { kind: 'erase'; id: number; touch: boolean; at: Pt; batch: ReturnType<DocumentStore['batch']>; c2d: CanvasRenderingContext2D | null };
/** O que está acontecendo com a caneta agora. */
type Gesture = PenGesture | HighlightGesture | EraseGesture;

function PdfPageImpl({ doc, index, size, scale, top, left, ink, ctx, hiddenVersion, role, night, ribbon }: Props) {
  const cssW = size.width * scale;
  const cssH = size.height * scale;
  const visible = role === 0;
  const keepMarks = visible && ctx.tool === 'highlighter' && !ctx.readOnly;
  const holderRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLCanvasElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  /** Traços na resolução cheia, só na parte à vista (com muito zoom). */
  const inkSharpRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const tipRef = useRef<HTMLCanvasElement>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(() => knownPage(doc, index));
  /** Imagem atual: canvas, pixels por ponto e com quais anotações escondidas. */
  const image = useRef<{ canvas: HTMLCanvasElement; density: number; version: string; mini: boolean } | null>(null);
  const version = `${hiddenVersion}${night ? ' noite' : ''}`;
  /** Como a imagem na tela foi escurecida; null = cores do PDF. As anotações acompanham. */
  const dusk = useRef<NightLook>(null);
  const detail = useRef<{ canvas: HTMLCanvasElement; area: Area; scale: number } | null>(null);
  const inkArea = useRef<{ area: Area; scale: number } | null>(null);
  const liveArea = useRef<{ area: Area; scale: number } | null>(null);
  const textReady = useRef<PageText | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const frame = useRef(0);
  const tipFrame = useRef(0);
  /** Grifos já soltos, terminando de assentar (não seguram nada: já estão gravados). */
  const settling = useRef<Flowing[]>([]);
  const flowFrame = useRef(0);
  /** Onde os grifos em movimento foram desenhados por último (css). */
  const flowArea = useRef<Bounds | null>(null);
  /** Traços apagados há pouco, sumindo; e as anotações que a página mostrava. */
  const ghosts = useRef<{ a: Annotation; start: number }[]>([]);
  const shown = useRef<Annotation[] | null>(null);
  /** Traço recém-terminado: entra por cima sem redesenhar a página toda. */
  const appendOnly = useRef<Annotation | null>(null);
  /** Parte suja da camada viva (css): só ela é limpa, não a página inteira. */
  const dirty = useRef<Bounds | null>(null);
  /** Parte dos traços a refazer no próximo quadro (borracha), em css. */
  const erased = useRef<{ ink: Bounds | null; marks: boolean } | null>(null);
  /** Posição da página na tela, lida uma vez por gesto (não a cada ponto). */
  const rectRef = useRef<DOMRect | null>(null);
  /** A página tem fundo próprio (não transparente): o grifo usa "multiplicar". */
  const [opaque, setOpaque] = useState(() => (page && backgrounds.get(page)) ?? false);
  /** Tentativas de desenhar que falharam (falta de memória, por exemplo). */
  const [tries, setTries] = useState(0);
  const retryTimer = useRef(0);
  const [round, setRound] = useState(0);
  const failed = tries >= MAX_TRIES;
  const retry = () => {
    setTries(0);
    setRound((n) => n + 1);
  };
  const drawFailed = () => {
    window.clearTimeout(retryTimer.current);
    retryTimer.current = window.setTimeout(() => setTries((n) => (image.current && n >= MAX_TRIES - 1 ? n : n + 1)), 500);
  };
  const roleRef = useRef(role);
  const docRef = useRef(doc);
  useEffect(() => {
    docRef.current = doc;
  }, [doc]);
  useEffect(() => {
    roleRef.current = role;
    kickQueue();
  }, [role]);

  useEffect(() => {
    let alive = true;
    let got: PDFPageProxy | null = null;
    void getPage(doc, index)
      .then((p) => {
        got = p;
        if (alive) setPage(p);
      })
      .catch(() => alive && setTries(MAX_TRIES));
    return () => {
      alive = false;
      window.clearTimeout(retryTimer.current);
      // Solta as imagens e os comandos de desenho que o pdf.js guarda desta página.
      window.setTimeout(() => got?.cleanup(), 0);
    };
  }, [doc, index, round]);

  const vp = useMemo(() => page?.getViewport({ scale }) ?? null, [page, scale]);
  const toCss = useMemo(() => {
    const [a, b, c, d, e, f] = (vp?.transform ?? [1, 0, 0, 1, 0, 0]) as number[];
    return (p: Pt): Pt => ({ x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f });
  }, [vp]);
  const toPdf = (p: Pt): Pt => {
    const [x, y] = vp!.convertToPdfPoint(p.x, p.y) as [number, number];
    return { x, y };
  };
  const cssBounds = (b: Bounds): Bounds => {
    const p = toCss({ x: b[0], y: b[1] });
    const q = toCss({ x: b[2], y: b[3] });
    return [Math.min(p.x, q.x), Math.min(p.y, q.y), Math.max(p.x, q.x), Math.max(p.y, q.y)];
  };

  const loadText = (p: PDFPageProxy) => {
    let reading = texts.get(p);
    if (!reading) {
      reading = p.getTextContent().then((c) => buildPageText(c.items, c.styles as never, fontWidths(p)));
      texts.set(p, reading);
      reading.catch(() => texts.delete(p));
    }
    return reading.then((t) => (textReady.current = t));
  };

  // ---------------------------------------------------------- imagem da página

  /** Desenha a página (ou uma parte) nas cores que valem agora. */
  const render = async (p: PDFPageProxy, density: number, signal: AbortSignal, region?: Area): Promise<HTMLCanvasElement | null> => {
    if (night && region && knownLook(p) === undefined) {
      // Já abriu com muito zoom: decide por uma versão pequena da página inteira.
      const small = await renderPage(p, 0.25, signal);
      if (!small) return null;
      lookOf(p, small);
      releaseCanvas(small);
    }
    const c = await renderPage(p, density, signal, { region });
    if (!c || !night) return c;
    const look = lookOf(p, c);
    if (!look) return c;
    const [w, h] = [size.width * density, size.height * density];
    return toNight(c, look, region && { x: region.x / w, y: region.y / h, w: region.w / w, h: region.h / h });
  };

  const setImage = (canvas: HTMLCanvasElement, density: number, mini = false) => {
    const holder = holderRef.current;
    if (!holder) return releaseCanvas(canvas);
    canvas.className = 'page-image';
    const look = (night && page && knownLook(page)) || null;
    const turned = look !== dusk.current;
    if (turned) dropDetail();
    if (detail.current) punchHole(canvas, detail.current.area, detail.current.scale * size.width, detail.current.scale * size.height);
    const old = image.current?.canvas;
    // Troca só com a nova pronta: nunca aparece a página em branco no meio.
    holder.insertBefore(canvas, holder.firstChild);
    holder.dataset.drawn = '';
    image.current = { canvas, density, version, mini };
    if (old) {
      old.remove();
      releaseCanvas(old);
    }
    if (!turned) return;
    // Papel, traços e grifos trocam de cor no mesmo instante.
    dusk.current = look;
    if (look) holder.dataset.night = '';
    else delete holder.dataset.night;
    paintInk();
    paintMarks();
  };

  const dropDetail = () => {
    const d = detail.current;
    if (!d) return;
    detail.current = null;
    punchHole(image.current?.canvas, null, cssW, cssH);
    d.canvas.remove();
    releaseCanvas(d.canvas);
  };

  useEffect(() => {
    if (!page || failed) return;
    if (!image.current) {
      const mini = copyMini(doc, `${index}:${version}`);
      if (mini) setImage(mini, mini.width / size.width, true);
    }
    const now = image.current;
    // Cada nova tentativa pede menos memória.
    const want = capScale(size, scale * screenDensity()) * 0.6 ** tries;
    const fresh = now && !now.mini && now.version === version;
    // Com muito zoom, a janela nítida cuida da leitura: a base não precisa ser refeita.
    const enough = needsWindow(size, scale) ? want * 0.5 : want * 0.95;
    if (fresh && now.density >= enough && now.density <= want * 1.7) return;

    const cancels: (() => void)[] = [];
    const start = () => {
      if (!image.current) {
        // Versão leve: só com a rolagem rápida. Parada, ela só atrasaria a nítida.
        cancels.push(
          enqueue(
            () => {
              const r = roleRef.current;
              if (image.current) return PRIORITY.quick;
              if (r === 3) return PRIORITY.near + 1.5;
              return activity.isFastScroll() ? (r === 0 ? PRIORITY.quick : PRIORITY.near) : null;
            },
            async (signal) => {
              if (image.current) return;
              const density = capScale(size, scale * 0.6);
              const c = await render(page, density, signal);
              if (c) setImage(c, density);
            },
          ),
        );
      }
      cancels.push(
        enqueue(
          () => {
            const r = roleRef.current;
            if (r === 3 || activity.isFastScroll()) return null;
            if (r !== 0) return PRIORITY.near + r - 1;
            return image.current ? PRIORITY.sharp : PRIORITY.quick;
          },
          async (signal) => {
            const c = await render(page, want, signal);
            if (!c) return signal.aborted ? undefined : drawFailed();
            setImage(c, want);
            setOpaque(hasOwnBackground(page, c));
          },
        ),
        // Lê o texto da página logo depois (o grifo começa na hora do toque).
        enqueue(
          () => (roleRef.current === 3 || activity.isFastScroll() ? null : PRIORITY.text + (roleRef.current ? 0.5 : 0)),
          () => loadText(page),
        ),
      );
    };
    // Depois do zoom espera um instante: podem vir vários seguidos.
    let timer = 0;
    if (image.current) timer = window.setTimeout(start, 90);
    else start();
    return () => {
      window.clearTimeout(timer);
      for (const c of cancels) c();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, scale, size, version, tries]);

  // Janela nítida: com muito zoom, a parte à vista na resolução cheia da tela.
  useEffect(() => {
    if (!page || !vp) return;
    if (!needsWindow(size, scale) || !visible) {
      dropDetail();
      if (inkArea.current) {
        inkArea.current = null;
        if (inkSharpRef.current) releaseCanvas(inkSharpRef.current);
        punchHole(inkRef.current, null, cssW, cssH);
      }
      return;
    }
    let cancelJob: (() => void) | null = null;
    let alive = true;
    let wanted: Area | null = null;
    const update = () => {
      const holder = holderRef.current;
      if (!alive || !holder) return;
      if (activity.busy()) return activity.whenFree(update);
      const view = visibleArea(holder, cssW, cssH);
      if (!view || (wanted && contains(wanted, view))) return;
      const area = windowAround(view, cssW, cssH);
      wanted = area;
      inkArea.current = { area, scale };
      paintInk();
      cancelJob?.();
      cancelJob = enqueue(
        () => (activity.isFastScroll() ? null : PRIORITY.detail),
        async (signal) => {
          const d = screenDensity();
          const c = await render(page, scale * d, signal, { x: area.x * d, y: area.y * d, w: area.w * d, h: area.h * d });
          if (!c) return;
          if (!alive || !holderRef.current) return releaseCanvas(c);
          dropDetail();
          c.className = 'page-detail';
          placeInPage(c, area, cssW, cssH);
          punchHole(image.current?.canvas, area, cssW, cssH);
          if (image.current) image.current.canvas.after(c);
          else holderRef.current.prepend(c);
          detail.current = { canvas: c, area, scale };
        },
      );
    };
    const timer = window.setTimeout(update, 60);
    const off = activity.onSettle(update);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      off();
      cancelJob?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, vp, scale, size, visible, version]);

  // Ao sair da tela, termina o que a caneta fazia. É a limpeza de layout: roda antes de a
  // sessão do PDF fechar, então o traço ainda é gravado.
  const finishRef = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    const off = activity.onInterrupt(() => finishRef.current());
    return () => {
      off();
      finishRef.current();
    };
  }, []);
  // E libera a memória das imagens.
  useEffect(() => {
    const canvases = [markRef.current, inkRef.current, inkSharpRef.current, liveRef.current, tipRef.current];
    return () => {
      dropDetail();
      cancelAnimationFrame(flowFrame.current);
      cancelAnimationFrame(frame.current);
      settling.current = [];
      ghosts.current = [];
      const img = image.current;
      if (img) {
        if (!img.mini) keepMini(docRef.current, `${index}:${img.version}`, img.canvas);
        img.canvas.remove();
        // Estava à vista (trocou de aba ou saltou para longe): fica pronta para a volta.
        if (!img.mini && roleRef.current === 0) bankPage(docRef.current, index, img);
        else releaseCanvas(img.canvas);
        image.current = null;
      }
      for (const c of canvases) if (c) releaseCanvas(c);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------------------------------------------------------- anotações

  /**
   * Desenha tinta na cor que vale na tela. No papel noturno ela inverte com o papel, menos
   * por cima de uma figura clara, que não inverteu: ali vale a cor de verdade.
   */
  const inked = (c2d: CanvasRenderingContext2D, color: string, draw: (tint: string) => void) => {
    const look = dusk.current;
    if (!look) return draw(color);
    const light = look.keep.filter((k) => k.light);
    if (!light.length) return draw(nightInk(color));
    const clip = (inside: boolean) => {
      c2d.save();
      c2d.beginPath();
      for (const k of light) c2d.rect(k.x0 * cssW, k.y0 * cssH, (k.x1 - k.x0) * cssW, (k.y1 - k.y0) * cssH);
      if (!inside) c2d.rect(0, 0, cssW, cssH);
      c2d.clip(inside ? 'nonzero' : 'evenodd');
      draw(inside ? color : nightInk(color));
      c2d.restore();
    };
    clip(false);
    clip(true);
  };
  const drawInk = (c2d: CanvasRenderingContext2D, a: Annotation) => inked(c2d, a.color, (tint) => drawAnnotation(c2d, a, toCss, scale, tint));
  const markColor = (color: string) => (dusk.current ? nightMark(color) : color);

  /** Redesenha os traços: a página toda ou só uma região (css). */
  const paintInk = (region?: Bounds) => {
    const list = ink.forPage(index).filter((a) => !isHighlight(a));
    const sharp = inkArea.current?.scale === scale ? inkArea.current.area : null;
    const layers: [HTMLCanvasElement | null, Area | null][] = [[inkRef.current, null]];
    if (sharp) layers.push([inkSharpRef.current, sharp]);
    for (const [canvas, area] of layers) {
      if (!canvas) continue;
      // A camada só ocupa memória se a página tiver traços.
      if (!list.length) {
        releaseCanvas(canvas);
        continue;
      }
      const part = region && canvas.width > 1;
      const c2d = prepareLayer(canvas, size, scale, area, !part);
      if (!c2d) continue;
      if (area) placeInPage(canvas, area, cssW, cssH);
      const s = part ? snapArea(c2d, region[0], region[1], region[2], region[3]) : area;
      c2d.save();
      if (part && s) {
        c2d.clearRect(s.x, s.y, s.w, s.h);
        c2d.beginPath();
        c2d.rect(s.x, s.y, s.w, s.h);
        c2d.clip();
      }
      for (const a of list) {
        if (s) {
          const b = cssBounds(annotationBounds(a));
          if (b[2] < s.x || b[0] > s.x + s.w || b[3] < s.y || b[1] > s.y + s.h) continue;
        }
        drawInk(c2d, a);
      }
      c2d.restore();
    }
    punchHole(inkRef.current, sharp, cssW, cssH);
  };

  /** Grifos em movimento agora: os que assentam ou somem e o que a caneta puxa. */
  const flowing = (): Flowing[] => {
    const g = gesture.current;
    return g?.kind === 'highlight' ? [...settling.current, { flow: g.flow, color: g.color, id: null }] : settling.current;
  };

  /** Redesenha os grifos (a página toda ou só uma região, em css), com os que estão em movimento. */
  const paintMarks = (region?: Bounds) => {
    const canvas = markRef.current;
    if (!canvas) return;
    const marks = ink.forPage(index).filter(isHighlight);
    const fresh: { rects: Bounds[]; color: string; opacity: number }[] = [];
    for (const { flow, color, id, ghost } of flowing()) {
      const at = id ? marks.findIndex((a) => a.id === id) : marks.length;
      if (at < 0) continue; // desfeito enquanto assentava
      const rects = flow.rects();
      if (at < marks.length) marks[at] = { ...(marks[at] as HighlightAnnotation), rects };
      else if (!ghost && rects.length) marks.push({ id: '', page: index, kind: 'highlight', color, rects, createdAt: 0 });
      if (flow.fresh > 0.01 && rects.length) fresh.push({ rects, color, opacity: flow.fresh });
    }
    if (!marks.length && !fresh.length && !keepMarks) {
      releaseCanvas(canvas);
      return;
    }
    const width = canvas.width;
    const c2d = prepareLayer(canvas, size, scale, null, !region);
    if (!c2d) return;
    const s = region && canvas.width === width ? snapArea(c2d, region[0] - 1, region[1] - 1, region[2] + 1, region[3] + 1) : null;
    c2d.save();
    if (s) {
      c2d.clearRect(s.x, s.y, s.w, s.h);
      c2d.beginPath();
      c2d.rect(s.x, s.y, s.w, s.h);
      c2d.clip();
    }
    const near = s
      ? marks.filter((a) => {
          const b = cssBounds(annotationBounds(a));
          return b[2] >= s.x - scale && b[0] <= s.x + s.w + scale && b[3] >= s.y - scale && b[1] <= s.y + s.h + scale;
        })
      : marks;
    for (const a of mergeHighlights(near)) drawAnnotation(c2d, a, toCss, scale, markColor(a.color));
    for (const f of fresh) drawFresh(c2d, f.rects, markColor(f.color), f.opacity, toCss);
    c2d.restore();
  };

  /** Um quadro do grifo: avança o movimento e refaz só a parte que mudou. */
  const flowTick = (now: number) => {
    flowFrame.current = 0;
    const g = gesture.current;
    let more = false;
    if (g?.kind === 'highlight') {
      if (g.ahead && now - g.movedAt > STALE_MS) {
        // A caneta parou: a previsão errou, a borda volta macia até ela.
        g.ahead = null;
        g.flow.aim(stripsOf(g), now, true);
      }
      more = g.flow.step(now) || !!g.ahead;
    }
    // Quem termina neste quadro ainda conta na área: falta pintar a forma final dele.
    const shown = flowing();
    const left = settling.current.filter((f) => f.flow.step(now));
    settling.current = left;
    let area: Bounds | null = null;
    for (const f of shown) for (const r of f.flow.rects()) area = union(area, cssBounds(r));
    const region = area ? union(flowArea.current, area) : flowArea.current;
    flowArea.current = area;
    if (region) paintMarks(region);
    if (more || left.length) scheduleFlow();
  };
  const flowTickRef = useRef(flowTick);
  useLayoutEffect(() => {
    flowTickRef.current = flowTick;
  });
  const scheduleFlow = () => {
    if (!flowFrame.current) flowFrame.current = requestAnimationFrame((now) => flowTickRef.current(now));
  };

  // Com o marca-texto na mão, a camada já fica pronta: o primeiro grifo sai sem engasgo.
  useEffect(() => {
    const canvas = markRef.current;
    if (!vp || !canvas) return;
    if (keepMarks) {
      const prepare = () => {
        if (canvas.isConnected && canvas.width <= 1) paintMarks();
      };
      const timer = window.setTimeout(() => activity.whenFree(prepare), 30);
      return () => window.clearTimeout(timer);
    }
    if (!settling.current.length && !ink.forPage(index).some(isHighlight)) releaseCanvas(canvas);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vp, keepMarks]);

  /** O que saiu da página esvanece rápido por cima do que ficou. O dado já mudou. */
  const fadeOut = (gone: Annotation[]) => {
    const g = gesture.current;
    if (!gone.length || gone.length > MAX_GHOSTS || !visible || reducedMotion.matches || g?.kind === 'pen') return;
    // Borracha por área: o resto do traço continua lá, só o pedaço some.
    if (g?.kind === 'erase' && ctx.settings.eraser.mode === 'area') return;
    const start = performance.now();
    for (const a of gone) {
      if (a.kind === 'highlight') {
        const fading = {
          fresh: HIGHLIGHT_ALPHA,
          rects: () => a.rects,
          step: (now: number) => {
            fading.fresh = HIGHLIGHT_ALPHA * fadeLeft(start, now);
            return fading.fresh > 0;
          },
        };
        settling.current.push({ flow: fading, color: a.color, id: null, ghost: true });
        for (const r of a.rects) flowArea.current = union(flowArea.current, cssBounds(r));
        scheduleFlow();
      } else if (!isHighlight(a)) ghosts.current.push({ a, start });
    }
    if (!ghosts.current.length) return;
    if (!readyLive()) ghosts.current = [];
    else if (g) schedulePaint(); // a borracha refaz tudo junto no quadro dela
    else paintOverlay();
  };

  // Voltou a uma página que estava à vista há pouco: ela já aparece pronta no primeiro quadro.
  const prepared = useRef(false);
  useLayoutEffect(() => {
    if (!vp || image.current) return;
    const kept = takePage(doc, index, version);
    if (!kept) return;
    // setImage desenha as camadas quando a página está no papel noturno.
    const turned = !!(night && page && knownLook(page));
    setImage(kept.canvas, kept.density);
    if (!turned) {
      paintInk();
      paintMarks();
    }
    prepared.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Redesenha quando muda o zoom ou as anotações desta página.
  useEffect(() => {
    if (!vp) return;
    const redraw = () => {
      const added = appendOnly.current;
      appendOnly.current = null;
      const before = shown.current;
      const list = ink.forPage(index);
      shown.current = list;
      if (added?.kind === 'highlight') return scheduleFlow(); // já está na tela, assentando
      if (before && before !== list && !added) fadeOut(before.filter((a) => !ink.get(a.id)));
      if (added && inkRef.current && inkRef.current.width > 1) {
        const c2d = prepareLayer(inkRef.current, size, scale, null, false);
        if (c2d) drawInk(c2d, added);
        const sharp = inkArea.current?.scale === scale ? inkArea.current.area : null;
        if (sharp && inkSharpRef.current) {
          const s2d = prepareLayer(inkSharpRef.current, size, scale, sharp, false);
          if (s2d) drawInk(s2d, added);
        }
        return;
      }
      if (gesture.current?.kind === 'erase' && erased.current) return; // a borracha refaz no quadro dela
      paintInk();
      paintMarks();
    };
    if (prepared.current) shown.current = ink.forPage(index);
    else redraw();
    prepared.current = false;
    return ink.subscribePage(index, redraw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vp, ink, index, scale, size]);

  // ---------------------------------------------------------- camada viva

  /** Deixa a camada viva pronta para desenhar (a página toda ou, com muito zoom, a parte à vista). */
  const readyLive = () => {
    const canvas = liveRef.current;
    const holder = holderRef.current;
    if (!canvas || !holder) return null;
    if (!needsWindow(size, scale, MAX_PIXELS)) {
      if (liveArea.current) canvas.removeAttribute('style');
      liveArea.current = null;
      return prepareLayer(canvas, size, scale, null, false);
    }
    const view = visibleArea(holder, cssW, cssH);
    let cur = liveArea.current;
    if (!cur || cur.scale !== scale || (view && !contains(cur.area, view))) {
      if (!view) return null;
      const shared = inkArea.current;
      const area = shared && shared.scale === scale && contains(shared.area, view) ? shared.area : windowAround(view, cssW, cssH);
      liveArea.current = cur = { area, scale };
      placeInPage(canvas, area, cssW, cssH);
    }
    return prepareLayer(canvas, size, scale, cur.area, false);
  };

  // Antes de a rolagem do novo zoom ser aplicada: sobra do zoom anterior deixaria a página torta.
  useLayoutEffect(() => {
    if (gesture.current?.kind !== 'pen') resetTip(tipRef.current);
  }, [scale]);

  // A página à vista já deixa a camada viva alocada: o primeiro traço sai na hora.
  useEffect(() => {
    if (!vp) return;
    let alive = true;
    if (visible) {
      const prepare = () => {
        if (!alive || gesture.current) return;
        readyLive()?.clearRect(0, 0, 1, 1);
      };
      const timer = window.setTimeout(() => activity.whenFree(prepare), 30);
      const off = needsWindow(size, scale, MAX_PIXELS) ? activity.onSettle(() => activity.whenFree(prepare)) : undefined;
      return () => {
        alive = false;
        window.clearTimeout(timer);
        off?.();
      };
    }
    const timer = window.setTimeout(() => {
      if (gesture.current) return;
      if (liveRef.current) releaseCanvas(liveRef.current);
      if (tipRef.current) releaseCanvas(tipRef.current);
    }, LIVE_IDLE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vp, scale, size, visible]);

  const markDirty = (x0: number, y0: number, x1: number, y1: number) => {
    const d = dirty.current;
    dirty.current = d ? [Math.min(d[0], x0), Math.min(d[1], y0), Math.max(d[2], x1), Math.max(d[3], y1)] : [x0, y0, x1, y1];
  };

  /** Limpa só o que foi desenhado na camada viva desde a última limpeza. */
  const clearLive = () => {
    const d = dirty.current;
    dirty.current = null;
    const c2d = d && liveRef.current && liveRef.current.width > 1 ? liveRef.current.getContext('2d') : null;
    if (!d || !c2d) return;
    const s = snapArea(c2d, d[0] - 1, d[1] - 1, d[2] + 1, d[3] + 1);
    c2d.clearRect(s.x, s.y, s.w, s.h);
  };

  /** Desenha na camada viva os pedaços do traço que já não mudam. */
  const drawSettled = (g: PenGesture) => {
    const groups = g.shape.settled();
    if (!groups.length) return;
    inked(g.c2d, g.color, (tint) => drawPenGroups(g.c2d, groups, tint, toCss, scale));
    markDirty(...penGroupsArea(groups, toCss, scale));
  };

  /** O fim do traço, ainda mudando: até a caneta, com a ponta afinada, mais a previsão. */
  const paintTip = (g: PenGesture, ahead: Pt[]) => {
    if (!tipRef.current) return;
    const rest = g.smoother.rest();
    const { pressure } = rest[rest.length - 1] ?? g.css[g.css.length - 1];
    const extra = [...rest.map((p) => ({ ...toPdf(p), pressure: p.pressure })), ...ahead.map((p) => ({ ...toPdf(p), pressure }))];
    const groups = g.shape.rest(extra);
    drawTip(tipRef.current, g.grid, penGroupsArea(groups, toCss, scale), cssW, cssH, (c2d) => inked(c2d, g.color, (tint) => drawPenGroups(c2d, groups, tint, toCss, scale)));
  };

  const lineEnds = (line: NonNullable<PenGesture['line']>): InkPoint[] => [line.from, line.to].map((p) => ({ ...toPdf(p), pressure: line.pressure }));

  /** A reta, ou o risco à mão a caminho dela. */
  const paintLine = (g: PenGesture) => {
    clearLive();
    if (!g.line) return;
    let points = lineEnds(g.line);
    const { bend } = g;
    const t = bend ? Math.min(1, (performance.now() - bend.start) / STRAIGHTEN_MS) : 1;
    if (bend && t < 1) {
      const [a, b] = points;
      const k = 1 - (1 - t) ** 3;
      points = bend.points.map((p) => ({
        x: p.x + (a.x + (b.x - a.x) * p.at - p.x) * k,
        y: p.y + (a.y + (b.y - a.y) * p.at - p.y) * k,
        pressure: p.pressure + (a.pressure - p.pressure) * k,
      }));
      cancelAnimationFrame(tipFrame.current);
      tipFrame.current = requestAnimationFrame(() => {
        if (gesture.current === g) paintLine(g);
      });
    } else g.bend = null;
    const groups = shapeGroups(points, g.width);
    inked(g.c2d, g.color, (tint) => drawPenGroups(g.c2d, groups, tint, toCss, scale));
    markDirty(...penGroupsArea(groups, toCss, scale));
  };

  /** Os pontos do risco, com a parte do caminho em que cada um está. */
  const bendFrom = (points: InkPoint[]): PenGesture['bend'] => {
    let length = 0;
    const along = points.map((p, i) => (length += i ? Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) : 0));
    const every = Math.ceil(points.length / 48);
    const kept = points.map((p, i) => ({ ...p, at: along[i] / (length || 1) })).filter((_, i) => i % every === 0 || i === points.length - 1);
    return { start: performance.now(), points: kept };
  };

  /** Caneta parada no fim de um risco quase reto: vira reta. */
  const checkHold = (g: PenGesture) => {
    if (gesture.current !== g || g.line) return;
    const wait = g.stillSince + HOLD_MS - performance.now();
    if (wait > 4) {
      g.holdTimer = window.setTimeout(() => checkHold(g), wait);
      return;
    }
    g.holdTimer = 0;
    if (!isNearlyStraight([...g.css, g.still], HOLD_MIN_LENGTH)) return;
    g.line = { from: g.css[0], to: snapLine(g.css[0], g.still), pressure: g.css.reduce((s, p) => s + p.pressure, 0) / g.css.length };
    cancelAnimationFrame(tipFrame.current);
    if (!reducedMotion.matches) g.bend = bendFrom(g.points);
    hideTip(tipRef.current);
    paintLine(g);
  };

  const noteStill = (g: PenGesture, p: Pt) => {
    if (Math.hypot(p.x - g.still.x, p.y - g.still.y) <= HOLD_SLACK) return;
    g.still = p;
    g.stillSince = performance.now();
    if (!g.holdTimer && ctx.settings.holdToStraighten) {
      g.holdTimer = window.setTimeout(() => checkHold(g), HOLD_MS);
    }
  };

  /** Camada viva fora da escrita: o que está sumindo e o círculo da borracha. */
  const paintOverlay = () => {
    const g = gesture.current;
    if (g?.kind === 'pen') return;
    clearLive();
    const now = performance.now();
    ghosts.current = ghosts.current.filter((f) => fadeLeft(f.start, now) > 0);
    const c2d = liveRef.current && liveRef.current.width > 1 ? liveRef.current.getContext('2d') : null;
    if (!c2d) return;
    // Do mais antigo ao mais novo: cada leva é desenhada cheia e a camada toda clareia junto
    // (traço a traço translúcido, as emendas apareceriam).
    const list = ghosts.current;
    let area: Bounds | null = null;
    list.forEach(({ a, start }, i) => {
      drawInk(c2d, a);
      area = union(area, cssBounds(annotationBounds(a)));
      const next = list[i + 1];
      if (next?.start === start) return;
      const s = snapArea(c2d, area[0], area[1], area[2], area[3]);
      c2d.save();
      c2d.globalCompositeOperation = 'destination-out';
      c2d.globalAlpha = 1 - fadeLeft(start, now) / (next ? fadeLeft(next.start, now) : 1);
      c2d.fillRect(s.x, s.y, s.w, s.h);
      c2d.restore();
    });
    if (area) markDirty(...(area as Bounds));
    if (g?.kind === 'erase') {
      const q = toCss(g.at);
      const r = ctx.settings.eraser.size;
      c2d.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      c2d.fillStyle = 'rgba(255, 255, 255, 0.5)';
      c2d.lineWidth = 1;
      c2d.beginPath();
      c2d.arc(q.x, q.y, r, 0, Math.PI * 2);
      c2d.fill();
      c2d.stroke();
      markDirty(q.x - r - 1, q.y - r - 1, q.x + r + 1, q.y + r + 1);
    }
    if (list.length) schedulePaint();
  };

  /** Uma vez por quadro: efeito da borracha e o que está sumindo. */
  const paintFrame = () => {
    frame.current = 0;
    const e = erased.current;
    erased.current = null;
    if (e?.ink) paintInk(e.ink);
    if (e?.marks) paintMarks();
    paintOverlay();
  };
  const schedulePaint = () => {
    if (!frame.current) frame.current = requestAnimationFrame(paintFrame);
  };

  // ---------------------------------------------------------- entrada

  const drawingInput = (e: PointerEvent) =>
    !ctx.readOnly && (e.pointerType === 'pen' || e.pointerType === 'mouse' || (ctx.fingerDraw && e.pointerType === 'touch' && activity.sinceWriting() > LANDING_MS));

  const local = (e: PointerEvent): Pt => {
    const rect = rectRef.current!;
    return { x: ((e.clientX - rect.left) * cssW) / rect.width, y: ((e.clientY - rect.top) * cssH) / rect.height };
  };

  const timed = (e: PointerEvent): TimedPt => ({ ...local(e), pressure: pressureOf(e), t: e.timeStamp });

  const eraseAt = (g: EraseGesture, p: Pt) => {
    const r = ctx.settings.eraser.size / scale;
    const { highlighterOnly, mode } = ctx.settings.eraser;
    for (const a of ink.forPage(index)) {
      const mark = isHighlight(a);
      if (highlighterOnly && !mark) continue;
      if (!hitTest(a, p, r)) continue;
      const pieces = mode === 'area' && a.kind === 'ink' ? eraseInkArea(a, p, r, newId) : [];
      if (!pieces) continue;
      const e = (erased.current ??= { ink: null, marks: false });
      if (mark) e.marks = true;
      else {
        const b = cssBounds(annotationBounds(a));
        e.ink = e.ink ? [Math.min(e.ink[0], b[0]), Math.min(e.ink[1], b[1]), Math.max(e.ink[2], b[2]), Math.max(e.ink[3], b[3])] : b;
      }
      g.batch.replace([a.id], pieces);
    }
  };

  const freeRect = (y: number) => {
    const h = (FREE_HIGHLIGHT * scale) / 2;
    return (x0: number, x1: number): Bounds => {
      const p = toPdf({ x: x0, y: y - h });
      const q = toPdf({ x: x1, y: y + h });
      return [Math.min(p.x, q.x), Math.min(p.y, q.y), Math.max(p.x, q.x), Math.max(p.y, q.y)];
    };
  };

  /** Faixas para a prévia: seguem as linhas do texto ou, sem texto, uma faixa reta. */
  const stripsOf = (g: HighlightGesture): Strip[] => {
    const tip = g.ahead ?? g.to;
    if (g.tracker && !g.finals.has(FREE)) return g.tracker.strips(tip, 1 / scale);
    const a = toCss(g.from);
    const b = toCss(tip);
    return [{ key: FREE, a: Math.min(a.x, b.x), b: Math.max(a.x, b.x), live: b.x < a.x ? 'a' : 'b', origin: a.x, rect: freeRect(a.y), px: 1 }];
  };

  /** Grifo fora do texto: uma faixa reta de onde a caneta desceu até onde está. */
  const freeMark = (g: HighlightGesture): Bounds[] => {
    const a = toCss(g.from);
    const b = toCss(g.to);
    const x0 = Math.min(a.x, b.x);
    const x1 = Math.max(a.x, b.x);
    g.finals = new Map<unknown, [number, number]>([[FREE, [x0, x1]]]);
    return x1 - x0 < 4 ? [] : [freeRect(a.y)(x0, x1)];
  };

  /** A caneta andou: escolhe as palavras e aponta a prévia para onde ela está. */
  const updateHighlight = (g: HighlightGesture, points: Pt[] = [g.to]) => {
    const t = textReady.current;
    if (t?.lines.length) g.tracker ??= new HighlightTracker(t, g.from, 10 / scale);
    let rects: Bounds[] | null = null;
    for (const p of points) rects = g.tracker?.move(p) ?? null;
    g.to = points[points.length - 1];
    if (rects && g.tracker) g.finals = g.tracker.finals();
    else rects = freeMark(g);
    g.rects = rects;
    g.flow.aim(stripsOf(g), performance.now());
    scheduleFlow();
  };

  const onPointerDown = (re: React.PointerEvent<HTMLDivElement>) => {
    const e = re.nativeEvent;
    if (!vp || !drawingInput(e) || activity.isPinching()) return;
    if (gesture.current) {
      // Um gesto ficou aberto (o sistema não avisou o fim): a caneta tem a vez.
      if (e.pointerType !== 'pen' && !gesture.current.touch) return;
      // Segundo dedo na tela é pinça ou desfazer: o risco do primeiro não vale.
      finish(e.pointerType === 'touch');
    }
    e.preventDefault();
    const target = re.currentTarget;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      /* ponteiro já encerrado */
    }
    rectRef.current = target.getBoundingClientRect();
    const id = e.pointerId;
    const touch = e.pointerType === 'touch';
    const css = local(e);
    const p = toPdf(css);

    if (ctx.tool === 'pen') {
      const c2d = readyLive();
      if (!c2d || !ctx.preset) return;
      const { color, width } = ctx.preset;
      ghosts.current = [];
      const first = { ...css, pressure: pressureOf(e) };
      const g: PenGesture = {
        kind: 'pen',
        id,
        touch,
        color,
        width,
        c2d,
        css: [first],
        points: [{ ...p, pressure: first.pressure }],
        smoother: new InkSmoother({ ...first, t: e.timeStamp }),
        shape: new PenShape(width),
        grid: c2d.getTransform(),
        start: performance.now(),
        client: { x: e.clientX, y: e.clientY },
        still: css,
        stillSince: performance.now(),
        holdTimer: 0,
        line: null,
        bend: null,
      };
      gesture.current = g;
      clearLive();
      // Um ponto já aparece no toque.
      g.shape.add(g.points[0]);
      paintTip(g, []);
    } else if (ctx.tool === 'highlighter') {
      if (!ctx.preset || !page) return;
      const g: HighlightGesture = { kind: 'highlight', id, touch, color: ctx.preset.color, from: p, to: p, tracker: null, rects: [], finals: new Map(), flow: new HighlightFlow(reducedMotion.matches), ahead: null, movedAt: performance.now(), client: { x: e.clientX, y: e.clientY } };
      gesture.current = g;
      if (!textReady.current) void loadText(page).then(() => gesture.current === g && updateHighlight(g), () => undefined);
    } else {
      const g: EraseGesture = { kind: 'erase', id, touch, at: p, batch: ink.batch(), c2d: readyLive() };
      gesture.current = g;
      eraseAt(g, p);
      schedulePaint();
    }
    // Daqui em diante há sempre um gesto aberto: finish() faz o par deste aviso.
    activity.penStart(touch);
  };

  const onPointerMove = (re: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    const e = re.nativeEvent;
    if (!g || g.id !== e.pointerId || !vp || !rectRef.current) return;
    e.preventDefault();
    const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const events = coalesced.length ? coalesced : [e];
    if (g.kind === 'pen') {
      const raw = local(events[events.length - 1]);
      noteStill(g, raw);
      if (g.line) {
        g.line.to = snapLine(g.line.from, raw);
        paintLine(g);
        return;
      }
      const from = g.css.length;
      for (const s of g.smoother.add(events.map(timed))) {
        g.css.push(s);
        const q = { ...toPdf(s), pressure: s.pressure };
        g.points.push(q);
        g.shape.add(q);
      }
      if (g.css.length > from) drawSettled(g);
      const step = Math.hypot(e.clientX - g.client.x, e.clientY - g.client.y);
      g.client = { x: e.clientX, y: e.clientY };
      const ahead = predicted(e, step).map(local);
      paintTip(g, ahead);
      cancelAnimationFrame(tipFrame.current);
      // Sem movimento novo até o próximo quadro, a previsão errou: recolhe até a caneta.
      if (ahead.length) {
        tipFrame.current = requestAnimationFrame(() => {
          tipFrame.current = requestAnimationFrame(() => {
            if (gesture.current === g && !g.line) paintTip(g, []);
          });
        });
      }
    } else if (g.kind === 'highlight') {
      const step = Math.hypot(e.clientX - g.client.x, e.clientY - g.client.y);
      g.client = { x: e.clientX, y: e.clientY };
      g.movedAt = performance.now();
      const next = predicted(e, step).pop();
      g.ahead = next ? toPdf(local(next)) : null;
      updateHighlight(g, events.map((ev) => toPdf(local(ev))));
    } else {
      // Movimento rápido: apaga também no caminho entre um ponto e outro.
      const step = Math.max(1, ctx.settings.eraser.size / scale / 2);
      for (const ev of events) {
        const p = toPdf(local(ev));
        const n = Math.min(40, Math.ceil(Math.hypot(p.x - g.at.x, p.y - g.at.y) / step));
        const from = g.at;
        for (let i = 1; i <= n; i++) eraseAt(g, { x: from.x + ((p.x - from.x) * i) / n, y: from.y + ((p.y - from.y) * i) / n });
        g.at = p;
      }
      schedulePaint();
    }
  };

  /** Fim do gesto. discard: joga fora (a pinça tomou o lugar do dedo). */
  const finish = (discard: boolean) => {
    const g = gesture.current;
    if (!g) return;
    gesture.current = null;
    rectRef.current = null;
    cancelAnimationFrame(frame.current);
    cancelAnimationFrame(tipFrame.current);
    frame.current = 0;
    activity.penEnd();
    if (g.kind === 'pen') {
      window.clearTimeout(g.holdTimer);
      if (!discard) commitPen(g);
      paintOverlay();
      hideTip(tipRef.current);
    } else if (g.kind === 'highlight') {
      // Passou ao lado do texto sem pegar palavra nenhuma: grifa onde passou, em vez de sumir.
      if (!discard && !g.rects.length) {
        g.rects = freeMark(g);
        g.flow.aim(stripsOf(g), performance.now());
      }
      // Um toque parado não grifa (só arrastar).
      const rects = g.rects.filter((r) => r[2] - r[0] > 1 && r[3] - r[1] > 1);
      const moved = Math.hypot(g.to.x - g.from.x, g.to.y - g.from.y) * scale >= 4;
      const keep = !discard && moved && rects.length > 0;
      // Grava já; o que falta é só a tinta assentando, sem segurar o próximo grifo.
      const mark: HighlightAnnotation = { id: newId(), page: index, kind: 'highlight', color: g.color, rects, createdAt: Date.now() };
      g.flow.settle(keep ? g.finals : new Map(), performance.now());
      settling.current.push({ flow: g.flow, color: g.color, id: keep ? mark.id : null });
      if (keep) {
        appendOnly.current = mark;
        ink.add(mark);
        appendOnly.current = null;
      }
      scheduleFlow();
    } else {
      const e = erased.current;
      erased.current = null;
      if (e?.ink) paintInk(e.ink);
      if (e?.marks) paintMarks();
      paintOverlay();
      g.batch.commit();
    }
  };

  const strokeOf = (g: PenGesture, points: InkPoint[]): InkAnnotation => ({
    id: newId(),
    page: index,
    kind: 'ink',
    tool: 'pen',
    color: g.color,
    width: g.width,
    points,
    createdAt: Date.now(),
    rv: INK_VERSION,
  });

  const commitPen = (g: PenGesture) => {
    let { points } = g;
    if (g.line) {
      points = lineEnds(g.line);
    } else {
      points.push(...g.smoother.rest().map((p) => ({ ...toPdf(p), pressure: p.pressure })));
      // Rabisco por cima de algo: apaga (como no GoodNotes).
      if (ctx.settings.scribbleErase && isScribble(points, performance.now() - g.start, scale)) {
        const hit = hitByScribble(ink.forPage(index), points, 4 / scale + g.width / 2);
        if (hit.length) {
          ink.remove(hit);
          // O rabisco some junto com o que ele apagou.
          if (ghosts.current.length) ghosts.current.push({ a: strokeOf(g, points), start: ghosts.current[ghosts.current.length - 1].start });
          return;
        }
      }
    }
    const stroke = strokeOf(g, points);
    appendOnly.current = stroke;
    ink.add(stroke);
    appendOnly.current = null;
  };

  const onPointerEnd = (re: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const g = gesture.current;
    if (!g || g.id !== re.pointerId) return;
    // O sistema cancelou no meio: o que já foi escrito fica.
    finish(cancelled && g.kind === 'pen' && g.css.length < 3 && !g.line);
  };

  useLayoutEffect(() => {
    finishRef.current = () => finish(false);
  });
  useEffect(
    () =>
      activity.onCancelFinger(() => {
        if (gesture.current?.touch) finish(true);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [vp, ink, ctx],
  );

  const cursor = ctx.readOnly ? 'default' : ctx.tool === 'eraser' ? 'cell' : ctx.tool === 'highlighter' ? 'text' : 'crosshair';

  return (
    <div ref={holderRef} data-page={index} className={opaque ? 'page opaque' : 'page'} style={{ top, left, width: cssW, height: cssH }}>
      <canvas ref={markRef} className="page-marks" />
      <canvas ref={inkRef} className="page-ink" />
      <canvas ref={inkSharpRef} className="page-ink" />
      <canvas ref={liveRef} className="page-live" />
      <canvas ref={tipRef} className="page-tip" />
      <div
        className="page-touch"
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => onPointerEnd(e, false)}
        onPointerCancel={(e) => onPointerEnd(e, true)}
      />
      {ribbon && <span className={ribbon === 'drop' ? 'page-ribbon drop' : 'page-ribbon'} />}
      {failed && (
        <button className="page-retry" onClick={retry}>
          Esta página não apareceu. Tentar de novo
        </button>
      )}
    </div>
  );
}

/**
 * A página desenha o próprio fundo (cor ou imagem por inteiro)? Aí o grifo não pode
 * ficar por baixo dela e passa a "multiplicar" por cima. Olha a imagem já pronta, bem reduzida.
 */
function hasOwnBackground(page: PDFPageProxy, image: HTMLCanvasElement): boolean {
  const known = backgrounds.get(page);
  if (known !== undefined) return known;
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 44;
  const c2d = c.getContext('2d', { willReadFrequently: true });
  if (!c2d) return false;
  c2d.drawImage(image, 0, 0, c.width, c.height);
  const { data } = c2d.getImageData(0, 0, c.width, c.height);
  let solid = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 250) solid++;
  releaseCanvas(c);
  const result = solid / (data.length / 4) > 0.8;
  backgrounds.set(page, result);
  return result;
}
const backgrounds = new WeakMap<PDFPageProxy, boolean>();
/** O texto de cada página, lido uma vez só enquanto o PDF está aberto. */
const texts = new WeakMap<PDFPageProxy, Promise<PageText>>();

export const PdfPage = memo(PdfPageImpl);
