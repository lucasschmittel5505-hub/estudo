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
import { HIGHLIGHT_ALPHA, penDiameter } from '../annotations/render';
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
    }
  | { kind: 'highlight'; id: number; from: Pt; to: Pt; anchor: number | null; rects: Bounds[] }
  | { kind: 'erase'; id: number; at: Pt; batch: ReturnType<DocumentStore['batch']> };

function PdfPageImpl({ doc, index, size, scale, top, left, ink, ctx, suspended, hiddenVersion }: Props) {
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

  // Com o marca-texto na mão, já prepara as letras da página (o grifo começa na hora).
  const tool = ctx.tool;
  useEffect(() => {
    if (tool !== 'highlighter' || !page || text.current) return;
    const idle = window.setTimeout(() => {
      text.current = page.getTextContent().then((c) => {
        const t = buildPageText(c.items, c.styles as never);
        textReady.current = t;
        return t;
      });
    }, 120);
    return () => window.clearTimeout(idle);
  }, [tool, page]);

  // Imagem da página: renderiza num canvas novo e só troca quando estiver pronto (sem piscar).
  useEffect(() => {
    if (!page || suspended) return;
    let cancelled = false;
    let task: RenderTask | null = null;
    const canvas = document.createElement('canvas');
    const timer = window.setTimeout(
      async () => {
        const dpr = window.devicePixelRatio || 1;
        const viewport = page.getViewport({ scale: capScale(size, scale * dpr, MAX_PDF_PIXELS) });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.className = 'page-image';
        task = page.render({ canvas, viewport, annotationMode: AnnotationMode.ENABLE_STORAGE });
        try {
          await task.promise;
        } catch {
          releaseCanvas(canvas);
          return;
        }
        if (cancelled || !holderRef.current) {
          releaseCanvas(canvas);
          return;
        }
        const old = holderRef.current.querySelector('canvas.page-image');
        holderRef.current.prepend(canvas);
        if (old instanceof HTMLCanvasElement) {
          releaseCanvas(old);
          old.remove();
        }
        hasImage.current = true;
      },
      hasImage.current ? 150 : 0,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      task?.cancel();
    };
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

  const clearLive = () => {
    const canvas = liveRef.current;
    if (!canvas) return;
    const c2d = canvas.getContext('2d');
    c2d?.setTransform(1, 0, 0, 1, 0, 0);
    c2d?.clearRect(0, 0, canvas.width, canvas.height);
  };

  /** Desenha só o trecho novo do traço: do meio do segmento anterior ao meio do atual. */
  const penSegment = (g: Extract<Gesture, { kind: 'pen' }>, from: number) => {
    const c2d = liveContext();
    const preset = ctx.preset;
    if (!c2d || !preset) return;
    const pts = g.css;
    c2d.strokeStyle = preset.color;
    c2d.lineCap = 'round';
    c2d.lineJoin = 'round';
    for (let i = Math.max(1, from); i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      c2d.lineWidth = Math.max(0.5, penDiameter(preset.width, b.pressure) * scale);
      c2d.beginPath();
      if (i === 1) {
        c2d.moveTo(a.x, a.y);
        c2d.lineTo((a.x + b.x) / 2, (a.y + b.y) / 2);
      } else {
        const p = pts[i - 2];
        c2d.moveTo((p.x + a.x) / 2, (p.y + a.y) / 2);
        c2d.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
      }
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
        c2d.fillRect(Math.min(p.x, q.x), Math.min(p.y, q.y), Math.abs(q.x - p.x), Math.abs(q.y - p.y));
      }
      c2d.restore();
    } else if (g.kind === 'erase') {
      const q = toCss(g.at);
      c2d.save();
      c2d.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      c2d.fillStyle = 'rgba(255, 255, 255, 0.5)';
      c2d.lineWidth = 1;
      c2d.beginPath();
      c2d.arc(q.x, q.y, ctx.settings.eraser.size, 0, Math.PI * 2);
      c2d.fill();
      c2d.stroke();
      c2d.restore();
    }
  };

  const schedulePaint = () => {
    if (!frame.current) frame.current = requestAnimationFrame(paintLive);
  };

  // ---------------------------------------------------------- entrada

  const drawingInput = (e: React.PointerEvent) =>
    e.pointerType === 'pen' || e.pointerType === 'mouse' || (ctx.fingerDraw && e.pointerType === 'touch');

  const local = (e: PointerEvent | React.PointerEvent) => {
    const rect = liveRef.current!.getBoundingClientRect();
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
        const smoother = new Streamliner(0.18, 0.35);
        const first = smoother.push({ ...css, pressure: e.pressure || 0.5 })!;
        gesture.current = {
          kind: 'pen',
          id,
          css: [first],
          points: [{ ...toPdf(first), pressure: first.pressure }],
          smoother,
          start: performance.now(),
        };
        clearLive();
        // Um ponto já aparece no toque.
        const c2d = liveContext();
        if (c2d && ctx.preset) {
          c2d.fillStyle = ctx.preset.color;
          c2d.beginPath();
          c2d.arc(first.x, first.y, (penDiameter(ctx.preset.width, first.pressure) * scale) / 2, 0, Math.PI * 2);
          c2d.fill();
        }
        break;
      }
      case 'highlighter': {
        const g: Gesture = { kind: 'highlight', id, from: p, to: p, anchor: null, rects: [] };
        gesture.current = g;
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
          const s = g.smoother.push({ ...local(ev), pressure: ev.pressure || 0.5 });
          if (!s) continue;
          g.css.push(s);
          g.points.push({ ...toPdf(s), pressure: s.pressure });
        }
        if (g.css.length > from) penSegment(g, from);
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
      };
      appendOnly.current = stroke;
      ink.add(stroke);
      clearLive();
      return;
    }

    clearLive();
    if (g.kind === 'highlight') {
      if (cancelled || !ctx.preset) return;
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
    <div ref={holderRef} className="page" style={{ top, left, width: cssW, height: cssH }}>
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
