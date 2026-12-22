/**
 * Uma página do PDF, em camadas: grifos, imagem do pdf.js (fundo transparente, por cima
 * dos grifos), traços, a camada "viva" (traço em andamento, borracha) e a ponta da caneta.
 *
 * Só o Apple Pencil (pointerType "pen") e o mouse anotam; o dedo rola e dá zoom,
 * a menos que "desenhar com o dedo" esteja ligado.
 *
 * Fluidez da caneta: cada movimento desenha só o pedacinho novo do traço na camada viva
 * (nada é redesenhado do começo), e a ponta provisória cobre o que falta até a caneta.
 * Ao levantar, o traço definitivo, igual ao que se via, entra na camada de traços.
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { DocumentStore } from '../annotations/documentStore';
import { eraseInkArea, hitByScribble, hitTest, isNearlyStraight, isScribble, snapLine } from '../annotations/geometry';
import { annotationBounds, type Annotation, type Bounds, type HighlightAnnotation, type InkAnnotation, type InkPoint, type Pt } from '../annotations/model';
import { easePressure, penDiameter, penSegment, RENDER_VERSION } from '../annotations/render';
import { Streamliner } from '../annotations/smoothing';
import type { Preset, Settings, ToolId } from '../settings/settings';
import { activity } from './activity';
import { drawAnnotation, mergeHighlights } from './canvasRender';
import {
  capScale,
  contains,
  copyMini,
  keepMini,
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
import { fontWidths, releaseCanvas, renderPage, type PageSize, type PDFDocumentProxy, type PDFPageProxy } from './pdfjs';
import { drawTip, hideTip, predicted } from './penTip';
import { enqueue, kickQueue, PRIORITY } from './renderQueue';
import { buildPageText, HighlightTracker, type PageText } from './textChars';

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
};

const newId = () => crypto.randomUUID();
/** Mouse e dedo não têm pressão: usam o meio. */
const pressureOf = (e: PointerEvent) => (e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5);
const isHighlight = (a: Annotation) => a.kind === 'highlight' || (a.kind === 'ink' && a.tool === 'highlighter');
const sameRects = (a: Bounds[], b: Bounds[]) => a.length === b.length && a.every((r, i) => r.every((v, k) => v === b[i][k]));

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
  smoother: Streamliner;
  start: number;
  /** Pressão alisada até o último trecho desenhado. */
  ease: number;
  /** Último ponto bruto (em pixels da janela), para medir o passo da previsão. */
  client: Pt;
  /** Onde e desde quando a caneta está parada. */
  still: Pt;
  stillSince: number;
  holdTimer: number;
  /** Já virou reta: a ponta acompanha a caneta. */
  line: { from: Pt; to: Pt; pressure: number } | null;
};
type HighlightGesture = {
  kind: 'highlight';
  id: number;
  touch: boolean;
  color: string;
  from: Pt;
  to: Pt;
  tracker: HighlightTracker | null;
  rects: Bounds[];
};
type EraseGesture = { kind: 'erase'; id: number; touch: boolean; at: Pt; batch: ReturnType<DocumentStore['batch']>; c2d: CanvasRenderingContext2D | null };
/** O que está acontecendo com a caneta agora. */
type Gesture = PenGesture | HighlightGesture | EraseGesture;

function PdfPageImpl({ doc, index, size, scale, top, left, ink, ctx, hiddenVersion, role }: Props) {
  const cssW = size.width * scale;
  const cssH = size.height * scale;
  const visible = role === 0;
  const holderRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLCanvasElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  /** Traços na resolução cheia, só na parte à vista (com muito zoom). */
  const inkSharpRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const tipRef = useRef<HTMLCanvasElement>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  /** Imagem atual: canvas, pixels por ponto e com quais anotações escondidas. */
  const image = useRef<{ canvas: HTMLCanvasElement; density: number; version: number; mini: boolean } | null>(null);
  const detail = useRef<{ canvas: HTMLCanvasElement; area: Area; scale: number } | null>(null);
  const inkArea = useRef<{ area: Area; scale: number } | null>(null);
  const liveArea = useRef<{ area: Area; scale: number } | null>(null);
  const text = useRef<Promise<PageText> | null>(null);
  const textReady = useRef<PageText | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const frame = useRef(0);
  const tipFrame = useRef(0);
  /** Traço recém-terminado: entra por cima sem redesenhar a página toda. */
  const appendOnly = useRef<Annotation | null>(null);
  /** Parte suja da camada viva (css): só ela é limpa, não a página inteira. */
  const dirty = useRef<Bounds | null>(null);
  /** Parte dos traços a refazer no próximo quadro (borracha), em css. */
  const erased = useRef<{ ink: Bounds | null; marks: boolean } | null>(null);
  /** Posição da página na tela, lida uma vez por gesto (não a cada ponto). */
  const rectRef = useRef<DOMRect | null>(null);
  /** A página tem fundo próprio (não transparente): o grifo usa "multiplicar". */
  const [opaque, setOpaque] = useState(false);
  const roleRef = useRef(role);
  useEffect(() => {
    roleRef.current = role;
    kickQueue();
  }, [role]);

  useEffect(() => {
    let alive = true;
    let got: PDFPageProxy | null = null;
    void doc
      .getPage(index + 1)
      .then((p) => {
        got = p;
        if (alive) setPage(p);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      // Solta as imagens e os comandos de desenho que o pdf.js guarda desta página.
      window.setTimeout(() => got?.cleanup(), 0);
    };
  }, [doc, index]);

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
    text.current ??= p.getTextContent().then((c) => {
      const t = buildPageText(c.items, c.styles as never, fontWidths(p));
      textReady.current = t;
      return t;
    });
    return text.current;
  };

  // ---------------------------------------------------------- imagem da página

  const setImage = (canvas: HTMLCanvasElement, density: number, mini = false) => {
    const holder = holderRef.current;
    if (!holder) return releaseCanvas(canvas);
    canvas.className = 'page-image';
    if (detail.current) punchHole(canvas, detail.current.area, detail.current.scale * size.width, detail.current.scale * size.height);
    const old = image.current?.canvas;
    // Troca só com a nova pronta: nunca aparece a página em branco no meio.
    holder.insertBefore(canvas, holder.firstChild);
    image.current = { canvas, density, version: hiddenVersion, mini };
    if (old) {
      old.remove();
      releaseCanvas(old);
    }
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
    if (!page) return;
    if (!image.current) {
      const mini = copyMini(doc, `${index}:${hiddenVersion}`);
      if (mini) setImage(mini, mini.width / size.width, true);
    }
    const now = image.current;
    const want = capScale(size, scale * screenDensity());
    const fresh = now && !now.mini && now.version === hiddenVersion;
    // Com muito zoom, a janela nítida cuida da leitura: a base não precisa ser refeita.
    const enough = needsWindow(size, scale) ? want * 0.5 : want * 0.95;
    if (fresh && now.density >= enough && now.density <= want * 1.7) return;

    const cancels: (() => void)[] = [];
    const start = () => {
      if (!image.current) {
        // Versão leve na hora: só se a página já está à vista, ou se a rolagem está rápida.
        cancels.push(
          enqueue(
            () => {
              const r = roleRef.current;
              if (r === 0 || image.current) return PRIORITY.quick;
              return r === 3 ? PRIORITY.near + 1.5 : activity.isFastScroll() ? PRIORITY.near : null;
            },
            async (signal) => {
              if (image.current) return;
              const density = capScale(size, scale * 0.6);
              const c = await renderPage(page, density, signal);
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
            return r === 0 ? PRIORITY.sharp : PRIORITY.near + r - 1;
          },
          async (signal) => {
            const c = await renderPage(page, want, signal);
            if (!c) return;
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
  }, [page, scale, size, hiddenVersion]);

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
          const c = await renderPage(page, scale * d, signal, { region: { x: area.x * d, y: area.y * d, w: area.w * d, h: area.h * d } });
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
  }, [page, vp, scale, size, visible, hiddenVersion]);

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
      const img = image.current;
      if (img) {
        if (!img.mini) keepMini(doc, `${index}:${img.version}`, img.canvas);
        img.canvas.remove();
        releaseCanvas(img.canvas);
        image.current = null;
      }
      if (detail.current) {
        detail.current.canvas.remove();
        releaseCanvas(detail.current.canvas);
        detail.current = null;
      }
      for (const c of canvases) if (c) releaseCanvas(c);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------------------------------------------------------- anotações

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
        drawAnnotation(c2d, a, toCss, scale);
      }
      c2d.restore();
    }
    punchHole(inkRef.current, sharp, cssW, cssH);
  };

  /** Redesenha os grifos. preview: o que está sendo puxado, já como vai ficar. */
  const paintMarks = (preview?: HighlightAnnotation) => {
    const canvas = markRef.current;
    if (!canvas) return;
    const marks = ink.forPage(index).filter(isHighlight);
    if (preview) marks.push(preview);
    if (!marks.length) {
      releaseCanvas(canvas);
      return;
    }
    const c2d = prepareLayer(canvas, size, scale, null, true);
    if (c2d) for (const a of mergeHighlights(marks)) drawAnnotation(c2d, a, toCss, scale);
  };

  // Redesenha quando muda o zoom ou as anotações desta página.
  useEffect(() => {
    if (!vp) return;
    const redraw = () => {
      const added = appendOnly.current;
      appendOnly.current = null;
      if (added && inkRef.current && inkRef.current.width > 1) {
        const c2d = prepareLayer(inkRef.current, size, scale, null, false);
        if (c2d) drawAnnotation(c2d, added, toCss, scale);
        const sharp = inkArea.current?.scale === scale ? inkArea.current.area : null;
        if (sharp && inkSharpRef.current) {
          const s2d = prepareLayer(inkSharpRef.current, size, scale, sharp, false);
          if (s2d) drawAnnotation(s2d, added, toCss, scale);
        }
        return;
      }
      if (gesture.current?.kind === 'erase' && erased.current) return; // a borracha refaz no quadro dela
      paintInk();
      paintMarks();
    };
    redraw();
    return ink.subscribePage(index, redraw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vp, ink, index, scale, size]);

  // ---------------------------------------------------------- camada viva

  /** Deixa a camada viva pronta para desenhar (a página toda ou, com muito zoom, a parte à vista). */
  const readyLive = () => {
    const canvas = liveRef.current;
    const holder = holderRef.current;
    if (!canvas || !holder) return null;
    if (!needsWindow(size, scale)) {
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
      const off = needsWindow(size, scale) ? activity.onSettle(() => activity.whenFree(prepare)) : undefined;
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

  /** Desenha só os trechos novos do traço (a mesma conta do traço final e do PDF). */
  const drawPenSegments = (g: PenGesture, from: number) => {
    const { c2d } = g;
    for (let i = Math.max(1, from); i < g.css.length; i++) {
      g.ease = easePressure(g.ease, g.css[i].pressure);
      const seg = penSegment(g.css, i, g.width, g.ease);
      const lw = seg.width * scale;
      c2d.lineWidth = lw;
      markDirty(
        Math.min(seg.start.x, seg.ctrl.x, seg.end.x) - lw,
        Math.min(seg.start.y, seg.ctrl.y, seg.end.y) - lw,
        Math.max(seg.start.x, seg.ctrl.x, seg.end.x) + lw,
        Math.max(seg.start.y, seg.ctrl.y, seg.end.y) + lw,
      );
      c2d.beginPath();
      c2d.moveTo(seg.start.x, seg.start.y);
      c2d.quadraticCurveTo(seg.ctrl.x, seg.ctrl.y, seg.end.x, seg.end.y);
      c2d.stroke();
    }
  };

  /** Do fim da tinta (meio do último trecho) até a caneta, mais a previsão. */
  const paintTip = (g: PenGesture, raw: Pt, ahead: Pt[]) => {
    if (!tipRef.current) return;
    const n = g.css.length;
    const last = g.css[n - 1];
    const from = n > 1 ? { x: (g.css[n - 2].x + last.x) / 2, y: (g.css[n - 2].y + last.y) / 2 } : last;
    drawTip(tipRef.current, { from, via: [last, raw, ...ahead], width: penDiameter(g.width, g.ease) * scale, color: g.color }, cssW, cssH);
  };

  const paintLine = (g: PenGesture) => {
    clearLive();
    if (!g.line) return;
    const { from, to, pressure } = g.line;
    const lw = penDiameter(g.width, pressure) * scale;
    g.c2d.lineWidth = lw;
    g.c2d.beginPath();
    g.c2d.moveTo(from.x, from.y);
    g.c2d.lineTo(to.x, to.y);
    g.c2d.stroke();
    markDirty(Math.min(from.x, to.x) - lw, Math.min(from.y, to.y) - lw, Math.max(from.x, to.x) + lw, Math.max(from.y, to.y) + lw);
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

  /** Uma vez por quadro: prévia do grifo ou efeito da borracha. */
  const paintFrame = () => {
    frame.current = 0;
    const g = gesture.current;
    if (g?.kind === 'highlight') paintMarks(asHighlight(g));
    if (g?.kind !== 'erase') return;
    const e = erased.current;
    erased.current = null;
    if (e?.ink) paintInk(e.ink);
    if (e?.marks) paintMarks();
    clearLive();
    const { c2d } = g;
    if (!c2d) return;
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
  };
  const schedulePaint = () => {
    if (!frame.current) frame.current = requestAnimationFrame(paintFrame);
  };

  // ---------------------------------------------------------- entrada

  const drawingInput = (e: PointerEvent) =>
    !ctx.readOnly && (e.pointerType === 'pen' || e.pointerType === 'mouse' || (ctx.fingerDraw && e.pointerType === 'touch'));

  const local = (e: PointerEvent): Pt => {
    const rect = rectRef.current!;
    return { x: ((e.clientX - rect.left) * cssW) / rect.width, y: ((e.clientY - rect.top) * cssH) / rect.height };
  };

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

  const asHighlight = (g: HighlightGesture): HighlightAnnotation => ({
    id: newId(),
    page: index,
    kind: 'highlight',
    color: g.color,
    rects: g.rects,
    createdAt: Date.now(),
  });

  /** Atualiza o grifo enquanto a caneta anda: segue as palavras ou, sem texto, uma faixa reta. */
  const updateHighlight = (g: HighlightGesture) => {
    const t = textReady.current;
    if (t?.lines.length) g.tracker ??= new HighlightTracker(t, g.from, 10 / scale);
    let rects = g.tracker?.move(g.to) ?? null;
    if (!rects) {
      const a = toCss(g.from);
      const b = toCss(g.to);
      const h = (FREE_HIGHLIGHT * scale) / 2;
      const p = toPdf({ x: Math.min(a.x, b.x), y: a.y - h });
      const q = toPdf({ x: Math.max(a.x, b.x), y: a.y + h });
      rects = Math.abs(b.x - a.x) < 4 ? [] : [[Math.min(p.x, q.x), Math.min(p.y, q.y), Math.max(p.x, q.x), Math.max(p.y, q.y)]];
    }
    if (sameRects(rects, g.rects)) return;
    g.rects = rects;
    schedulePaint();
  };

  const onPointerDown = (re: React.PointerEvent<HTMLDivElement>) => {
    const e = re.nativeEvent;
    if (!vp || !drawingInput(e) || activity.isPinching()) return;
    if (gesture.current) {
      // Um gesto ficou aberto (o sistema não avisou o fim): a caneta tem a vez.
      if (e.pointerType !== 'pen' && !gesture.current.touch) return;
      finish(false);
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
      const smoother = new Streamliner(0.15, 0.35);
      const first = smoother.push({ ...css, pressure: pressureOf(e) })!;
      gesture.current = {
        kind: 'pen',
        id,
        touch,
        color,
        width,
        c2d,
        css: [first],
        points: [{ ...p, pressure: first.pressure }],
        smoother,
        start: performance.now(),
        ease: first.pressure,
        client: { x: e.clientX, y: e.clientY },
        still: css,
        stillSince: performance.now(),
        holdTimer: 0,
        line: null,
      };
      clearLive();
      c2d.strokeStyle = color;
      c2d.lineCap = 'round';
      c2d.lineJoin = 'round';
      // Um ponto já aparece no toque.
      c2d.fillStyle = color;
      c2d.beginPath();
      const r = (penDiameter(width, first.pressure) * scale) / 2;
      c2d.arc(first.x, first.y, r, 0, Math.PI * 2);
      c2d.fill();
      markDirty(first.x - r, first.y - r, first.x + r, first.y + r);
    } else if (ctx.tool === 'highlighter') {
      if (!ctx.preset || !page) return;
      const g: HighlightGesture = { kind: 'highlight', id, touch, color: ctx.preset.color, from: p, to: p, tracker: null, rects: [] };
      gesture.current = g;
      if (!textReady.current) void loadText(page).then(() => gesture.current === g && updateHighlight(g), () => undefined);
    } else {
      const g: EraseGesture = { kind: 'erase', id, touch, at: p, batch: ink.batch(), c2d: readyLive() };
      gesture.current = g;
      eraseAt(g, p);
      schedulePaint();
    }
    // Daqui em diante há sempre um gesto aberto: finish() faz o par deste aviso.
    activity.penStart();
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
      for (const ev of events) {
        const s = g.smoother.push({ ...local(ev), pressure: pressureOf(ev) });
        if (!s) continue;
        g.css.push(s);
        g.points.push({ ...toPdf(s), pressure: s.pressure });
      }
      if (g.css.length > from) drawPenSegments(g, from);
      const step = Math.hypot(e.clientX - g.client.x, e.clientY - g.client.y);
      g.client = { x: e.clientX, y: e.clientY };
      const ahead = predicted(e, step).map(local);
      paintTip(g, raw, ahead);
      cancelAnimationFrame(tipFrame.current);
      // Sem movimento novo até o próximo quadro, a previsão errou: recolhe até a caneta.
      if (ahead.length) {
        tipFrame.current = requestAnimationFrame(() => {
          tipFrame.current = requestAnimationFrame(() => {
            if (gesture.current === g && !g.line) paintTip(g, raw, []);
          });
        });
      }
    } else if (g.kind === 'highlight') {
      for (const ev of events) {
        g.to = toPdf(local(ev));
        updateHighlight(g);
      }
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
      clearLive();
      hideTip(tipRef.current);
    } else if (g.kind === 'highlight') {
      // Um toque parado não grifa (só arrastar).
      const rects = g.rects.filter((r) => r[2] - r[0] > 1 && r[3] - r[1] > 1);
      const moved = Math.hypot(g.to.x - g.from.x, g.to.y - g.from.y) * scale >= 4;
      if (discard || !moved || !rects.length) paintMarks();
      else ink.add({ ...asHighlight(g), rects });
    } else {
      const e = erased.current;
      erased.current = null;
      if (e?.ink) paintInk(e.ink);
      if (e?.marks) paintMarks();
      clearLive();
      g.batch.commit();
    }
  };

  const commitPen = (g: PenGesture) => {
    let { points } = g;
    if (g.line) {
      points = [g.line.from, g.line.to].map((p) => ({ ...toPdf(p), pressure: g.line!.pressure }));
    } else {
      const end = g.smoother.end();
      if (end) points.push({ ...toPdf(end), pressure: end.pressure });
      // Rabisco por cima de algo: apaga (como no GoodNotes).
      if (ctx.settings.scribbleErase && isScribble(points, performance.now() - g.start, scale)) {
        const hit = hitByScribble(ink.forPage(index), points, 4 / scale + g.width / 2);
        if (hit.length) {
          ink.remove(hit);
          return;
        }
      }
    }
    const stroke: InkAnnotation = {
      id: newId(),
      page: index,
      kind: 'ink',
      tool: 'pen',
      color: g.color,
      width: g.width,
      points,
      createdAt: Date.now(),
      rv: RENDER_VERSION,
    };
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

export const PdfPage = memo(PdfPageImpl);
