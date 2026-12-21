/**
 * Uma página do PDF: imagem do pdf.js + camada de grifos (multiplicar) + camada de
 * traços + camada "viva" (o traço em andamento, o grifo sendo puxado, a borracha).
 *
 * Só o Apple Pencil (pointerType "pen") e o mouse anotam; o dedo rola e dá zoom,
 * a menos que "desenhar com o dedo" esteja ligado.
 *
 * Fluidez da caneta: cada movimento desenha só o pedacinho novo do traço na camada
 * viva (nada é redesenhado do começo). Ao levantar a caneta, o traço definitivo,
 * com o acabamento de pressão, entra na camada de traços por cima do que já existe.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { AnnotationMode, type PageViewport, type PDFPageProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';

import type { DocumentStore } from '../annotations/documentStore';
import { eraseInkArea, hitByScribble, hitTest, isScribble } from '../annotations/geometry';
import type { Annotation, Bounds, HighlightAnnotation, InkAnnotation, InkPoint, Pt } from '../annotations/model';
import { easePressure, HIGHLIGHT_ALPHA, penDiameter, penSegment, RENDER_VERSION } from '../annotations/render';
import { Streamliner } from '../annotations/smoothing';
import type { Preset, Settings, ToolId } from '../settings/settings';
import { drawAnnotation } from './canvasRender';
import type { PageSize, PDFDocumentProxy } from './pdfjs';
import { buildPageText, glyphAt, rangeRects, type PageText } from './textChars';

/** Limites de pixels por canvas: o Safari do iPad derruba a página se passar muito da memória. */
const MAX_PDF_PIXELS = 7_000_000;
const MAX_INK_PIXELS = 5_000_000;
/** Altura do grifo livre (em PDF sem texto, como escaneados), em pontos. */
const FREE_HIGHLIGHT = 13;

export type ToolContext = {
  tool: ToolId;
  preset: Preset | null;
  settings: Settings;
  fingerDraw: boolean;
};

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
  /** Durante o gesto de pinça, não renderiza de novo (só estica a imagem). */
  suspended: boolean;
  /** Muda quando anotações passam a ser escondidas do pdf.js (redesenha a página). */
  hiddenVersion: number;
  /** Página principal da tela: redesenha primeiro depois do zoom. */
  priority: boolean;
};

function capScale(size: PageSize, wanted: number, maxPixels: number) {
  const area = size.width * wanted * size.height * wanted;
  return area > maxPixels ? Math.sqrt(maxPixels / (size.width * size.height)) : wanted;
}

function releaseCanvas(c: HTMLCanvasElement) {
  c.width = 0;
  c.height = 0;
}

const newId = () => crypto.randomUUID();
/** Mouse e dedo não têm pressão: usam o meio. */
const pressureOf = (e: PointerEvent | React.PointerEvent) => (e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5);
const isHighlight = (a: Annotation) => a.kind === 'highlight' || (a.kind === 'ink' && a.tool === 'highlighter');

/** O que está acontecendo com a caneta agora. */
type Gesture =
  | {
      kind: 'pen';
      id: number;
      /** Pontos em pixels da tela (css) e em pontos do PDF. */
      css: InkPoint[];
      points: InkPoint[];
      smoother: Streamliner;
      start: number;
      /** Pressão alisada até o último trecho desenhado. */
      ease: number;
    }
  | { kind: 'highlight'; id: number; from: Pt; to: Pt; anchor: number | null; rects: Bounds[] }
  | { kind: 'erase'; id: number; at: Pt; batch: ReturnType<DocumentStore['batch']> };

function PdfPageImpl({ doc, index, size, scale, top, left, ink, ctx, suspended, hiddenVersion, priority }: Props) {
  const cssW = size.width * scale;
  const cssH = size.height * scale;
  const holderRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLCanvasElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const hasImage = useRef(false);
  const text = useRef<Promise<PageText> | null>(null);
  const textReady = useRef<PageText | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const frame = useRef(0);
  /** Traço recém-terminado: entra por cima sem redesenhar a página toda. */
  const appendOnly = useRef<Annotation | null>(null);
  /** Parte suja da camada viva (css): só ela é limpa, não a página inteira. */
  const dirty = useRef<[number, number, number, number] | null>(null);
  /** Posição da página na tela, lida uma vez por gesto (não a cada ponto). */
  const rectRef = useRef<DOMRect | null>(null);
  /** A página tem fundo próprio (não transparente): o grifo usa "multiplicar". */
  const [opaque, setOpaque] = useState(false);
  const priorityRef = useRef(priority);
  useEffect(() => {
    priorityRef.current = priority;
  }, [priority]);

  useEffect(() => {
    let alive = true;
    void doc.getPage(index + 1).then((p) => alive && setPage(p));
    return () => {
      alive = false;
    };
  }, [doc, index]);

  const vp: PageViewport | null = useMemo(() => page?.getViewport({ scale }) ?? null, [page, scale]);
  const toCss = (p: Pt): Pt => {
    const [x, y] = vp!.convertToViewportPoint(p.x, p.y) as [number, number];
    return { x, y };
  };
  const toPdf = (p: Pt): Pt => {
    const [x, y] = vp!.convertToPdfPoint(p.x, p.y) as [number, number];
    return { x, y };
  };

  const loadText = () => {
    if (!page) return null;
    if (!text.current) {
      text.current = page.getTextContent().then((c) => {
        const t = buildPageText(c.items, c.styles as never);
        textReady.current = t;
        return t;
      });
    }
    return text.current;
  };

  // Imagem da página: renderiza num canvas novo e só troca quando estiver pronto (sem piscar).
  // Na primeira vez, uma versão leve aparece na hora e a nítida entra depois.
  // O fundo é transparente: o grifo fica por baixo do texto sem efeito de mistura.
  useEffect(() => {
    if (!page || suspended) return;
    let cancelled = false;
    let task: RenderTask | null = null;
    const draw = async (pixelScale: number) => {
      const canvas = document.createElement('canvas');
      const viewport = page.getViewport({ scale: pixelScale });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.className = 'page-image';
      task = page.render({ canvas, viewport, annotationMode: AnnotationMode.ENABLE_STORAGE, background: 'rgba(0,0,0,0)' });
      try {
        await task.promise;
      } catch {
        releaseCanvas(canvas);
        return false;
      }
      const holder = holderRef.current;
      if (cancelled || !holder) {
        releaseCanvas(canvas);
        return false;
      }
      const old = holder.querySelector('canvas.page-image');
      holder.insertBefore(canvas, holder.firstChild);
      if (old instanceof HTMLCanvasElement) {
        releaseCanvas(old);
        old.remove();
      }
      return canvas;
    };
    const run = async () => {
      const dpr = window.devicePixelRatio || 1;
      if (!hasImage.current) {
        const quick = await draw(capScale(size, scale * 0.6, MAX_PDF_PIXELS));
        if (!quick) return;
        hasImage.current = true;
      }
      const sharp = await draw(capScale(size, scale * dpr, MAX_PDF_PIXELS));
      if (!sharp) return;
      void hasOwnBackground(page).then((v) => !cancelled && setOpaque(v));
      // Lê o texto da página já (o grifo começa na hora do toque).
      if (!text.current) window.setTimeout(() => void loadText(), 60);
    };
    const delay = !hasImage.current ? 0 : priorityRef.current ? 120 : 380;
    const timer = window.setTimeout(() => void run(), delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      task?.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, scale, suspended, size, hiddenVersion]);

  // Ao sair da tela, libera a memória das imagens.
  useEffect(() => {
    const holder = holderRef.current;
    const canvases = [markRef.current, inkRef.current, liveRef.current];
    return () => {
      holder?.querySelectorAll('canvas.page-image').forEach((c) => releaseCanvas(c as HTMLCanvasElement));
      for (const c of canvases) if (c) releaseCanvas(c);
    };
  }, []);

  // Camadas de anotações: redesenham quando muda o zoom ou as anotações desta página.
  useEffect(() => {
    const inkCanvas = inkRef.current;
    const markCanvas = markRef.current;
    if (!inkCanvas || !markCanvas || !vp) return;
    const map = (p: Pt) => {
      const [x, y] = vp.convertToViewportPoint(p.x, p.y) as [number, number];
      return { x, y };
    };
    const redraw = () => {
      const added = appendOnly.current;
      appendOnly.current = null;
      if (added && !isHighlight(added) && inkCanvas.width > 0) {
        const c2d = prepareCanvas(inkCanvas, size, scale, false);
        if (c2d) drawAnnotation(c2d, added, map, scale);
        return;
      }
      const list = ink.forPage(index);
      const marks = list.filter(isHighlight);
      const rest = list.filter((a) => !isHighlight(a));
      // A camada de grifos só ocupa memória se a página tiver grifos.
      if (marks.length) {
        const m2d = prepareCanvas(markCanvas, size, scale, true);
        if (m2d) for (const a of marks) drawAnnotation(m2d, a, map, scale);
      } else releaseCanvas(markCanvas);
      const c2d = prepareCanvas(inkCanvas, size, scale, true);
      if (c2d) for (const a of rest) drawAnnotation(c2d, a, map, scale);
    };
    if (!suspended) redraw();
    return ink.subscribePage(index, redraw);
  }, [vp, ink, index, scale, size, suspended]);

  // ---------------------------------------------------------- camada viva

  const liveContext = () => (liveRef.current ? prepareCanvas(liveRef.current, size, scale, false) : null);

  const markDirty = (x0: number, y0: number, x1: number, y1: number) => {
    const d = dirty.current;
    dirty.current = d ? [Math.min(d[0], x0), Math.min(d[1], y0), Math.max(d[2], x1), Math.max(d[3], y1)] : [x0, y0, x1, y1];
  };

  /** Limpa só o que foi desenhado na camada viva desde a última limpeza. */
  const clearLive = () => {
    const canvas = liveRef.current;
    const d = dirty.current;
    dirty.current = null;
    if (!canvas || !d || canvas.width === 0) return;
    const c2d = canvas.getContext('2d');
    if (!c2d) return;
    const k = canvas.width / cssW;
    c2d.setTransform(1, 0, 0, 1, 0, 0);
    const pad = 3;
    c2d.clearRect(Math.floor((d[0] - pad) * k), Math.floor((d[1] - pad) * k), Math.ceil((d[2] - d[0] + 2 * pad) * k), Math.ceil((d[3] - d[1] + 2 * pad) * k));
  };

  /** Desenha só os trechos novos do traço (a mesma conta do traço final e do PDF). */
  const drawPenSegments = (g: Extract<Gesture, { kind: 'pen' }>, from: number) => {
    const c2d = liveContext();
    const preset = ctx.preset;
    if (!c2d || !preset) return;
    c2d.strokeStyle = preset.color;
    c2d.lineCap = 'round';
    c2d.lineJoin = 'round';
    for (let i = Math.max(1, from); i < g.css.length; i++) {
      g.ease = easePressure(g.ease, g.css[i].pressure);
      const seg = penSegment(g.css, i, preset.width, g.ease);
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

  const paintLive = () => {
    frame.current = 0;
    const g = gesture.current;
    if (!g || g.kind === 'pen') return;
    clearLive();
    const c2d = liveContext();
    if (!c2d) return;
    if (g.kind === 'highlight' && ctx.preset) {
      c2d.save();
      c2d.globalAlpha = HIGHLIGHT_ALPHA;
      c2d.fillStyle = ctx.preset.color;
      for (const r of g.rects) {
        const p = toCss({ x: r[0], y: r[3] });
        const q = toCss({ x: r[2], y: r[1] });
        const x = Math.min(p.x, q.x);
        const y = Math.min(p.y, q.y);
        const w = Math.abs(q.x - p.x);
        const h = Math.abs(q.y - p.y);
        c2d.fillRect(x, y, w, h);
        markDirty(x, y, x + w, y + h);
      }
      c2d.restore();
    } else if (g.kind === 'erase') {
      const q = toCss(g.at);
      c2d.save();
      c2d.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      c2d.fillStyle = 'rgba(255, 255, 255, 0.5)';
      c2d.lineWidth = 1;
      c2d.beginPath();
      const r = ctx.settings.eraser.size;
      c2d.arc(q.x, q.y, r, 0, Math.PI * 2);
      c2d.fill();
      c2d.stroke();
      c2d.restore();
      markDirty(q.x - r - 2, q.y - r - 2, q.x + r + 2, q.y + r + 2);
    }
  };

  const schedulePaint = () => {
    if (!frame.current) frame.current = requestAnimationFrame(paintLive);
  };

  // ---------------------------------------------------------- entrada

  const drawingInput = (e: React.PointerEvent) =>
    e.pointerType === 'pen' || e.pointerType === 'mouse' || (ctx.fingerDraw && e.pointerType === 'touch');

  const local = (e: PointerEvent | React.PointerEvent) => {
    const rect = rectRef.current ?? liveRef.current!.getBoundingClientRect();
    // Durante a pinça o elemento pode estar esticado; corrige pela proporção real.
    return { x: ((e.clientX - rect.left) * cssW) / rect.width, y: ((e.clientY - rect.top) * cssH) / rect.height };
  };

  const eraseAt = (g: Extract<Gesture, { kind: 'erase' }>, p: Pt) => {
    const r = ctx.settings.eraser.size / scale;
    const onlyHighlighter = ctx.settings.eraser.highlighterOnly;
    for (const a of ink.forPage(index)) {
      if (onlyHighlighter && !isHighlight(a)) continue;
      if (!hitTest(a, p, r)) continue;
      if (ctx.settings.eraser.mode === 'area' && a.kind === 'ink') {
        const pieces = eraseInkArea(a, p, r, newId);
        if (pieces) g.batch.replace([a.id], pieces);
      } else g.batch.replace([a.id], []);
    }
  };

  /** Atualiza o grifo enquanto a caneta anda: segue as letras ou, sem texto, uma faixa reta. */
  const updateHighlight = (g: Extract<Gesture, { kind: 'highlight' }>) => {
    const t = textReady.current;
    const tol = 10 / scale;
    if (t && t.glyphs.length) {
      if (g.anchor === null) g.anchor = glyphAt(t, g.from, tol);
      if (g.anchor !== null) {
        const end = glyphAt(t, g.to, tol * 2.5);
        if (end !== null) g.rects = rangeRects(t, g.anchor, end);
        return;
      }
    }
    const h = FREE_HIGHLIGHT / 2;
    g.rects = [[Math.min(g.from.x, g.to.x), g.from.y - h, Math.max(g.from.x, g.to.x), g.from.y + h]];
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!vp || gesture.current || !drawingInput(e)) return;
    e.preventDefault();
    rectRef.current = e.currentTarget.getBoundingClientRect();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ponteiro já encerrado */
    }
    const id = e.pointerId;
    const css = local(e);
    const p = toPdf(css);

    switch (ctx.tool) {
      case 'pen': {
        const smoother = new Streamliner(0.15, 0.35);
        const first = smoother.push({ ...css, pressure: pressureOf(e) })!;
        gesture.current = {
          kind: 'pen',
          id,
          css: [first],
          points: [{ ...toPdf(first), pressure: first.pressure }],
          smoother,
          start: performance.now(),
          ease: first.pressure,
        };
        clearLive();
        // Um ponto já aparece no toque.
        const c2d = liveContext();
        if (c2d && ctx.preset) {
          c2d.fillStyle = ctx.preset.color;
          c2d.beginPath();
          const r = (penDiameter(ctx.preset.width, first.pressure) * scale) / 2;
          c2d.arc(first.x, first.y, r, 0, Math.PI * 2);
          c2d.fill();
          markDirty(first.x - r, first.y - r, first.x + r, first.y + r);
        }
        break;
      }
      case 'highlighter': {
        const g: Gesture = { kind: 'highlight', id, from: p, to: p, anchor: null, rects: [] };
        gesture.current = g;
        // Enquanto arrasta, a prévia "multiplica" com a página (a letra não some).
        e.currentTarget.classList.add('marking');
        if (!textReady.current) {
          void loadText()?.then(() => {
            if (gesture.current === g) {
              updateHighlight(g);
              schedulePaint();
            }
          });
        }
        break;
      }
      case 'eraser': {
        const g: Gesture = { kind: 'erase', id, at: p, batch: ink.batch() };
        gesture.current = g;
        eraseAt(g, p);
        schedulePaint();
        break;
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId || !vp) return;
    e.preventDefault();
    const native = e.nativeEvent;
    const coalesced = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [];
    const events = coalesced.length ? coalesced : [native];
    switch (g.kind) {
      case 'pen': {
        const from = g.css.length;
        for (const ev of events) {
          const s = g.smoother.push({ ...local(ev), pressure: pressureOf(ev) });
          if (!s) continue;
          g.css.push(s);
          g.points.push({ ...toPdf(s), pressure: s.pressure });
        }
        if (g.css.length > from) drawPenSegments(g, from);
        break;
      }
      case 'highlight':
        g.to = toPdf(local(native));
        if (textReady.current) updateHighlight(g);
        schedulePaint();
        break;
      case 'erase': {
        // Movimento rápido: apaga também no caminho entre um ponto e outro.
        for (const ev of events) {
          const p = toPdf(local(ev));
          const dist = Math.hypot(p.x - g.at.x, p.y - g.at.y);
          const step = Math.max(1, ctx.settings.eraser.size / scale / 2);
          const n = Math.min(40, Math.ceil(dist / step));
          for (let i = 1; i <= n; i++) eraseAt(g, { x: g.at.x + ((p.x - g.at.x) * i) / n, y: g.at.y + ((p.y - g.at.y) * i) / n });
          g.at = p;
        }
        schedulePaint();
        break;
      }
    }
  };

  const finish = (e: React.PointerEvent<HTMLCanvasElement>, cancelled = false) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    rectRef.current = null;
    e.currentTarget.classList.remove('marking');
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = 0;

    if (g.kind === 'pen') {
      const preset = ctx.preset;
      if (cancelled || !preset) {
        clearLive();
        return;
      }
      const end = g.smoother.end();
      if (end) g.points.push({ ...toPdf(end), pressure: end.pressure });
      const duration = performance.now() - g.start;
      // Rabisco por cima de algo: apaga (como no GoodNotes).
      if (ctx.settings.scribbleErase && isScribble(g.points, duration)) {
        const hit = hitByScribble(ink.forPage(index), g.points, 4 / scale + preset.width);
        if (hit.length) {
          clearLive();
          ink.remove(hit);
          return;
        }
      }
      const stroke: InkAnnotation = {
        id: newId(),
        page: index,
        kind: 'ink',
        tool: 'pen',
        color: preset.color,
        width: preset.width,
        points: g.points,
        createdAt: Date.now(),
        rv: RENDER_VERSION,
      };
      appendOnly.current = stroke;
      ink.add(stroke);
      clearLive();
      return;
    }

    clearLive();
    if (g.kind === 'highlight') {
      if (cancelled || !ctx.preset) return;
      // Um toque parado não grifa (só arrastar).
      if (Math.hypot(g.to.x - g.from.x, g.to.y - g.from.y) * scale < 4) return;
      updateHighlight(g);
      const rects = g.rects.filter((r) => r[2] - r[0] > 1);
      if (rects.length === 0) return;
      const mark: HighlightAnnotation = {
        id: newId(),
        page: index,
        kind: 'highlight',
        color: ctx.preset.color,
        rects,
        createdAt: Date.now(),
      };
      ink.add(mark);
    } else if (g.kind === 'erase') {
      g.batch.commit();
    }
  };

  const cursor = ctx.tool === 'eraser' ? 'cell' : ctx.tool === 'highlighter' ? 'text' : 'crosshair';

  return (
    <div ref={holderRef} className={opaque ? 'page opaque' : 'page'} style={{ top, left, width: cssW, height: cssH }}>
      <canvas ref={markRef} className="page-marks" style={{ width: cssW, height: cssH }} />
      <canvas ref={inkRef} className="page-ink" style={{ width: cssW, height: cssH }} />
      <canvas
        ref={liveRef}
        className="page-live"
        style={{ width: cssW, height: cssH, cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finish(e)}
        onPointerCancel={(e) => finish(e, true)}
      />
    </div>
  );
}

/**
 * A página desenha o próprio fundo (cor ou imagem por inteiro)? Aí o grifo não pode
 * ficar por baixo dela e passa a "multiplicar" por cima. Olha só alguns pontos.
 */
async function hasOwnBackground(page: PDFPageProxy): Promise<boolean> {
  const known = backgroundCache.get(page);
  if (known !== undefined) return known;
  const vp = page.getViewport({ scale: 48 / page.getViewport({ scale: 1 }).width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(vp.width));
  canvas.height = Math.max(1, Math.floor(vp.height));
  const c2d = canvas.getContext('2d', { willReadFrequently: true });
  if (!c2d) return false;
  try {
    // canvasContext: desenha aqui mesmo, para poder ler os pontos depois.
    await page.render({ canvasContext: c2d, canvas, viewport: vp, background: 'rgba(0,0,0,0)', annotationMode: AnnotationMode.DISABLE }).promise;
  } catch {
    return false;
  }
  const data = c2d.getImageData(0, 0, canvas.width, canvas.height).data;
  let solid = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 250) solid++;
  const result = solid / (data.length / 4) > 0.8;
  releaseCanvas(canvas);
  backgroundCache.set(page, result);
  return result;
}
const backgroundCache = new WeakMap<PDFPageProxy, boolean>();

/** Ajusta um canvas ao tamanho da página; devolve o contexto já na escala da tela. */
function prepareCanvas(canvas: HTMLCanvasElement, size: PageSize, scale: number, clear: boolean) {
  const k = capScale(size, scale * (window.devicePixelRatio || 1), MAX_INK_PIXELS) / scale;
  const w = Math.floor(size.width * scale * k);
  const h = Math.floor(size.height * scale * k);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const c2d = canvas.getContext('2d');
  if (!c2d) return null;
  c2d.setTransform(1, 0, 0, 1, 0, 0);
  if (clear) c2d.clearRect(0, 0, w, h);
  c2d.setTransform(k, 0, 0, k, 0, 0);
  return c2d;
}

export const PdfPage = memo(PdfPageImpl);
