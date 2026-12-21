/**
 * Uma página do PDF: imagem renderizada pelo pdf.js + camada de tinta por cima.
 *
 * Caneta: só o Apple Pencil (pointerType "pen") desenha; o dedo rola e dá zoom,
 * a menos que "desenhar com o dedo" esteja ligado (útil no iPhone).
 */
import { memo, useEffect, useRef, useState } from 'react';
import { AnnotationMode, type PDFPageProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';

import type { DocumentStore } from '../annotations/documentStore';
import type { InkAnnotation, InkPoint } from '../annotations/model';
import { Streamliner } from '../annotations/smoothing';
import { drawAnnotation } from './canvasRender';
import type { PageSize, PDFDocumentProxy } from './pdfjs';

/** Limites de pixels por canvas: o Safari do iPad derruba a página se passar muito da memória. */
const MAX_PDF_PIXELS = 7_000_000;
const MAX_INK_PIXELS = 5_000_000;

export type PenSettings = { color: string; width: number };

type Props = {
  doc: PDFDocumentProxy;
  index: number;
  size: PageSize;
  /** Pixels de tela por ponto do PDF. */
  scale: number;
  top: number;
  left: number;
  ink: DocumentStore;
  pen: PenSettings;
  fingerDraw: boolean;
  /** Durante o gesto de pinça, não renderiza de novo (só estica a imagem). */
  suspended: boolean;
  /** Muda quando as anotações do app passam a ser escondidas do pdf.js (redesenha a página). */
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

function drawStroke(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], width: number, color: string) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (pts.length === 1) {
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[0].x + 0.01, pts[0].y);
  } else {
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2;
      const my = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
  }
  ctx.stroke();
}

function PdfPageImpl({ doc, index, size, scale, top, left, ink, pen, fingerDraw, suspended, hiddenVersion }: Props) {
  const cssW = size.width * scale;
  const cssH = size.height * scale;
  const holderRef = useRef<HTMLDivElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const hasImage = useRef(false);

  useEffect(() => {
    let alive = true;
    void doc.getPage(index + 1).then((p) => alive && setPage(p));
    return () => {
      alive = false;
    };
  }, [doc, index]);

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
    const inkCanvas = inkRef.current;
    const liveCanvas = liveRef.current;
    return () => {
      if (liveCanvas) releaseCanvas(liveCanvas);
      holder?.querySelectorAll('canvas.page-image').forEach((c) => releaseCanvas(c as HTMLCanvasElement));
      if (inkCanvas) releaseCanvas(inkCanvas);
    };
  }, []);

  // Camada de tinta: redesenha quando muda o zoom ou os traços desta página.
  useEffect(() => {
    const canvas = inkRef.current;
    if (!canvas || !page) return;
    const redraw = () => {
      const dpr = window.devicePixelRatio || 1;
      const k = capScale(size, scale * dpr, MAX_INK_PIXELS) / scale;
      const w = Math.floor(cssW * k);
      const h = Math.floor(cssH * k);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform(k, 0, 0, k, 0, 0);
      const vp = page.getViewport({ scale });
      const toCss = (p: { x: number; y: number }) => {
        const [x, y] = vp.convertToViewportPoint(p.x, p.y) as [number, number];
        return { x, y };
      };
      for (const a of ink.forPage(index)) drawAnnotation(ctx, a, toCss, scale);
    };
    if (!suspended) redraw();
    return ink.subscribePage(index, redraw);
  }, [page, ink, index, scale, size, cssW, cssH, suspended]);

  // Entrada da caneta. O traço em andamento é desenhado numa camada própria ("viva"),
  // redesenhada inteira a cada quadro da tela: sem emendas e sem acumular trabalho.
  const active = useRef<{
    id: number;
    css: { x: number; y: number }[];
    points: InkPoint[];
    smoother: Streamliner;
    frame: number;
  } | null>(null);

  const canDraw = (e: React.PointerEvent) => e.pointerType === 'pen' || (fingerDraw && e.pointerType === 'touch');

  const toLocal = (e: PointerEvent | React.PointerEvent) => {
    const rect = liveRef.current!.getBoundingClientRect();
    // Durante a pinça o elemento pode estar esticado; corrige pela proporção real.
    return {
      x: ((e.clientX - rect.left) * cssW) / rect.width,
      y: ((e.clientY - rect.top) * cssH) / rect.height,
      pressure: e.pressure || 0.5,
    };
  };

  const paintLive = () => {
    const cur = active.current;
    const canvas = liveRef.current;
    if (!cur || !canvas) return;
    cur.frame = 0;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const k = canvas.width / cssW;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawStroke(ctx, cur.css, pen.width * scale, pen.color);
  };

  const schedulePaint = () => {
    const cur = active.current;
    if (cur && !cur.frame) cur.frame = requestAnimationFrame(paintLive);
  };

  const addPoint = (p: { x: number; y: number; pressure: number }) => {
    const cur = active.current!;
    const vp = page!.getViewport({ scale });
    cur.css.push({ x: p.x, y: p.y });
    const [x, y] = vp.convertToPdfPoint(p.x, p.y) as [number, number];
    cur.points.push({ x, y, pressure: p.pressure });
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canDraw(e) || !page || active.current) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ponteiro já encerrado */
    }
    // A camada viva usa a mesma resolução da camada de tinta.
    const live = liveRef.current!;
    const inkCanvas = inkRef.current!;
    if (live.width !== inkCanvas.width || live.height !== inkCanvas.height) {
      live.width = inkCanvas.width;
      live.height = inkCanvas.height;
    }
    const smoother = new Streamliner(0.35, 0.6);
    active.current = { id: e.pointerId, css: [], points: [], smoother, frame: 0 };
    addPoint(smoother.push(toLocal(e))!);
    schedulePaint();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cur = active.current;
    if (!cur || cur.id !== e.pointerId || !page) return;
    e.preventDefault();
    const native = e.nativeEvent;
    const coalesced = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [];
    for (const ev of coalesced.length ? coalesced : [native]) {
      const p = cur.smoother.push(toLocal(ev));
      if (p) addPoint(p);
    }
    schedulePaint();
  };

  const finish = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cur = active.current;
    if (!cur || cur.id !== e.pointerId) return;
    const tail = cur.smoother.end();
    if (tail) addPoint(tail);
    if (cur.frame) cancelAnimationFrame(cur.frame);
    active.current = null;
    const stroke: InkAnnotation = {
      id: crypto.randomUUID(),
      page: index,
      kind: 'ink',
      tool: 'pen',
      color: pen.color,
      width: pen.width,
      points: cur.points,
      createdAt: Date.now(),
    };
    ink.add(stroke);
    // O traço já foi desenhado na camada de tinta; limpa a camada viva.
    const live = liveRef.current;
    live?.getContext('2d')?.clearRect(0, 0, live.width, live.height);
  };

  return (
    <div
      ref={holderRef}
      className="page"
      style={{ top, left, width: cssW, height: cssH }}
      aria-label={`Página ${index + 1}`}
      data-page={index}
    >
      <canvas ref={inkRef} className="page-ink" />
      <canvas
        ref={liveRef}
        className={fingerDraw ? 'page-live finger-draw' : 'page-live'}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={finish}
      />
    </div>
  );
}

export const PdfPage = memo(PdfPageImpl);
