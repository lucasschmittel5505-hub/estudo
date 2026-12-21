/**
 * Uma página do PDF: imagem renderizada pelo pdf.js + camada de tinta por cima.
 *
 * Caneta: só o Apple Pencil (pointerType "pen") desenha; o dedo rola e dá zoom,
 * a menos que "desenhar com o dedo" esteja ligado (útil no iPhone).
 */
import { memo, useEffect, useRef, useState } from 'react';
import type { PDFPageProxy, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';

import type { InkPoint, Stroke } from '../annotations/model';
import type { InkStore } from './inkStore';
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
  ink: InkStore;
  pen: PenSettings;
  fingerDraw: boolean;
  /** Durante o gesto de pinça, não renderiza de novo (só estica a imagem). */
  suspended: boolean;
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

function PdfPageImpl({ doc, index, size, scale, top, left, ink, pen, fingerDraw, suspended }: Props) {
  const cssW = size.width * scale;
  const cssH = size.height * scale;
  const holderRef = useRef<HTMLDivElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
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
        task = page.render({ canvas, viewport });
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
  }, [page, scale, suspended, size]);

  // Ao sair da tela, libera a memória das imagens.
  useEffect(() => {
    const holder = holderRef.current;
    const inkCanvas = inkRef.current;
    return () => {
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
      for (const s of ink.forPage(index)) {
        const pts = s.points.map((p) => {
          const [x, y] = vp.convertToViewportPoint(p.x, p.y) as [number, number];
          return { x, y };
        });
        drawStroke(ctx, pts, s.width * scale, s.color);
      }
    };
    if (!suspended) redraw();
    return ink.subscribePage(index, redraw);
  }, [page, ink, index, scale, size, cssW, cssH, suspended]);

  // Entrada da caneta.
  const active = useRef<{ id: number; css: { x: number; y: number }[]; points: InkPoint[] } | null>(null);

  const canDraw = (e: React.PointerEvent) => e.pointerType === 'pen' || (fingerDraw && e.pointerType === 'touch');

  const toLocal = (e: PointerEvent | React.PointerEvent) => {
    const rect = inkRef.current!.getBoundingClientRect();
    // Durante a pinça o elemento pode estar esticado; corrige pela proporção real.
    return {
      x: ((e.clientX - rect.left) * cssW) / rect.width,
      y: ((e.clientY - rect.top) * cssH) / rect.height,
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canDraw(e) || !page || active.current) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ponteiro já encerrado */
    }
    const p = toLocal(e);
    const vp = page.getViewport({ scale });
    const [x, y] = vp.convertToPdfPoint(p.x, p.y) as [number, number];
    active.current = { id: e.pointerId, css: [p], points: [{ x, y, pressure: e.pressure || 0.5 }] };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cur = active.current;
    if (!cur || cur.id !== e.pointerId || !page) return;
    e.preventDefault();
    const native = e.nativeEvent;
    const events = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [native];
    const vp = page.getViewport({ scale });
    const ctx = inkRef.current!.getContext('2d')!;
    for (const ev of events.length ? events : [native]) {
      const p = toLocal(ev);
      const last = cur.css[cur.css.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) < 0.6) continue;
      cur.css.push(p);
      const [x, y] = vp.convertToPdfPoint(p.x, p.y) as [number, number];
      cur.points.push({ x, y, pressure: ev.pressure || 0.5 });
    }
    // Desenho imediato só do trecho novo, para a menor latência possível.
    const n = cur.css.length;
    if (n >= 2) {
      const seg = cur.css.slice(Math.max(0, n - 3));
      drawStroke(ctx, seg, pen.width * scale, pen.color);
    }
  };

  const finish = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cur = active.current;
    if (!cur || cur.id !== e.pointerId) return;
    active.current = null;
    const stroke: Stroke = {
      id: crypto.randomUUID(),
      page: index,
      tool: 'pen',
      color: pen.color,
      width: pen.width,
      points: cur.points,
      createdAt: Date.now(),
    };
    ink.add(stroke);
  };

  return (
    <div
      ref={holderRef}
      className="page"
      style={{ top, left, width: cssW, height: cssH }}
      aria-label={`Página ${index + 1}`}
    >
      <canvas
        ref={inkRef}
        className={fingerDraw ? 'page-ink finger-draw' : 'page-ink'}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={finish}
      />
    </div>
  );
}

export const PdfPage = memo(PdfPageImpl);
