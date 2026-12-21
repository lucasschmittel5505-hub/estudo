/**
 * Uma página do PDF: imagem do pdf.js + camada de anotações + camada "viva"
 * (o traço em andamento, o laço, a borracha e a seleção).
 *
 * Só o Apple Pencil (pointerType "pen") desenha; o dedo rola e dá zoom,
 * a menos que "desenhar com o dedo" esteja ligado.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { AnnotationMode, type PageViewport, type PDFPageProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';

import type { DocumentStore } from '../annotations/documentStore';
import {
  eraseInkArea,
  hitByScribble,
  hitTest,
  isScribble,
  recognizeShape,
  selectWithLasso,
  snapHighlight,
  type TextLineBox,
} from '../annotations/geometry';
import {
  annotationBounds,
  mapAnnotation,
  type Annotation,
  type InkAnnotation,
  type InkPoint,
  type Pt,
  type ShapeAnnotation,
  type TextAnnotation,
} from '../annotations/model';
import { Streamliner } from '../annotations/smoothing';
import { PAPER_COLORS, type Preset, type Settings, type ToolId } from '../settings/settings';
import { drawAnnotation, wrapText } from './canvasRender';
import type { PageSize, PDFDocumentProxy } from './pdfjs';
import { textLineBoxes } from './textLines';

/** Limites de pixels por canvas: o Safari do iPad derruba a página se passar muito da memória. */
const MAX_PDF_PIXELS = 7_000_000;
const MAX_INK_PIXELS = 5_000_000;
const HOLD_MS = 550;
const TEXT_BOX_WIDTH = 230;

export type Selection = { page: number; ids: string[] };
export type TextEdit = { page: number; id?: string; at?: Pt };

/** Tudo o que a página precisa saber sobre a ferramenta e o estado do editor. */
export type ToolContext = {
  tool: ToolId;
  preset: Preset | null;
  settings: Settings;
  fingerDraw: boolean;
  selection: Selection | null;
  setSelection: (s: Selection | null) => void;
  revealed: Set<string>;
  toggleTape: (id: string, page: number) => void;
  editing: TextEdit | null;
  setEditing: (e: TextEdit | null) => void;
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

const newId = () => crypto.randomUUID();

/** O que está acontecendo com a caneta agora. */
type Gesture =
  | {
      kind: 'ink';
      id: number;
      points: InkPoint[];
      smoother: Streamliner;
      start: number;
      lastMove: number;
      anchor: Pt;
      holdTimer: number;
      shape: ShapeAnnotation | null;
    }
  | { kind: 'shape'; id: number; from: Pt; to: Pt }
  | { kind: 'tape'; id: number; from: Pt; to: Pt }
  | { kind: 'erase'; id: number; at: Pt; batch: ReturnType<DocumentStore['batch']> }
  | { kind: 'lasso'; id: number; path: Pt[] }
  | { kind: 'move'; id: number; from: Pt; originals: Annotation[]; batch: ReturnType<DocumentStore['batch']> }
  | { kind: 'resize'; id: number; anchor: Pt; from: Pt; originals: Annotation[]; batch: ReturnType<DocumentStore['batch']> }
  | { kind: 'tap'; id: number; at: Pt; start: number };

function PdfPageImpl({ doc, index, size, scale, top, left, ink, ctx, suspended, hiddenVersion }: Props) {
  const cssW = size.width * scale;
  const cssH = size.height * scale;
  const holderRef = useRef<HTMLDivElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const hasImage = useRef(false);
  const textLines = useRef<Promise<TextLineBox[]> | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const frame = useRef(0);
  const paper = ctx.settings.paper;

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
        const colors = PAPER_COLORS[paper];
        task = page.render({
          canvas,
          viewport,
          annotationMode: AnnotationMode.ENABLE_STORAGE,
          ...(colors ? { pageColors: colors } : {}),
        });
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
  }, [page, scale, suspended, size, hiddenVersion, paper]);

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

  const editingId = ctx.editing?.page === index ? ctx.editing.id : undefined;
  const revealed = ctx.revealed;

  // Camada de anotações: redesenha quando muda o zoom ou as anotações desta página.
  useEffect(() => {
    const canvas = inkRef.current;
    if (!canvas || !vp) return;
    const redraw = () => {
      const dpr = window.devicePixelRatio || 1;
      const k = capScale(size, scale * dpr, MAX_INK_PIXELS) / scale;
      const w = Math.floor(cssW * k);
      const h = Math.floor(cssH * k);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const c2d = canvas.getContext('2d');
      if (!c2d) return;
      c2d.setTransform(1, 0, 0, 1, 0, 0);
      c2d.clearRect(0, 0, w, h);
      c2d.setTransform(k, 0, 0, k, 0, 0);
      const map = (p: Pt) => {
        const [x, y] = vp.convertToViewportPoint(p.x, p.y) as [number, number];
        return { x, y };
      };
      const skip = editingId ? new Set([editingId]) : undefined;
      // Marca-texto embaixo, o resto por cima.
      const list = ink.forPage(index);
      const low = list.filter((a) => a.kind === 'ink' && a.tool === 'highlighter');
      const high = list.filter((a) => !(a.kind === 'ink' && a.tool === 'highlighter'));
      for (const a of [...low, ...high]) drawAnnotation(c2d, a, map, scale, { revealedTapes: revealed, skip });
    };
    if (!suspended) redraw();
    return ink.subscribePage(index, redraw);
  }, [vp, ink, index, scale, size, cssW, cssH, suspended, revealed, editingId]);

  // ---------------------------------------------------------- camada viva

  const selectionHere = ctx.selection?.page === index ? ctx.selection : null;

  const selectionBounds = (): [number, number, number, number] | null => {
    if (!selectionHere) return null;
    const anns = selectionHere.ids.map((id) => ink.get(id)).filter((a): a is Annotation => !!a);
    if (anns.length === 0) return null;
    const b = anns.map(annotationBounds);
    return [Math.min(...b.map((x) => x[0])), Math.min(...b.map((x) => x[1])), Math.max(...b.map((x) => x[2])), Math.max(...b.map((x) => x[3]))];
  };

  /** Caixa da seleção na tela (css): esquerda, topo, direita, base. */
  const selectionCss = () => {
    const b = selectionBounds();
    if (!b || !vp) return null;
    const p1 = toCss({ x: b[0], y: b[3] });
    const p2 = toCss({ x: b[2], y: b[1] });
    return { l: Math.min(p1.x, p2.x) - 6, t: Math.min(p1.y, p2.y) - 6, r: Math.max(p1.x, p2.x) + 6, b: Math.max(p1.y, p2.y) + 6 };
  };

  const paintLive = () => {
    frame.current = 0;
    const canvas = liveRef.current;
    const inkCanvas = inkRef.current;
    if (!canvas || !vp || !inkCanvas) return;
    if (canvas.width !== inkCanvas.width || canvas.height !== inkCanvas.height) {
      canvas.width = inkCanvas.width;
      canvas.height = inkCanvas.height;
    }
    const c2d = canvas.getContext('2d');
    if (!c2d) return;
    const k = canvas.width / cssW;
    c2d.setTransform(1, 0, 0, 1, 0, 0);
    c2d.clearRect(0, 0, canvas.width, canvas.height);
    c2d.setTransform(k, 0, 0, k, 0, 0);
    const g = gesture.current;
    const preset = ctx.preset;
    const tint = getComputedStyle(canvas).getPropertyValue('--tint') || '#6a46c2';

    if (g?.kind === 'ink' && preset) {
      const preview: Annotation = g.shape ?? {
        id: 'live',
        page: index,
        kind: 'ink',
        tool: ctx.tool as InkAnnotation['tool'],
        color: preset.color,
        width: preset.width,
        points: g.points,
        createdAt: 0,
      };
      drawAnnotation(c2d, preview, toCss, scale);
    } else if (g?.kind === 'shape' && preset) {
      drawAnnotation(c2d, makeShape(g.from, g.to), toCss, scale);
    } else if (g?.kind === 'tape' && preset) {
      drawAnnotation(c2d, makeTape(g.from, g.to), toCss, scale);
    } else if (g?.kind === 'lasso') {
      c2d.save();
      c2d.setLineDash([5, 5]);
      c2d.strokeStyle = tint;
      c2d.lineWidth = 1.5;
      c2d.fillStyle = 'rgba(106, 70, 194, 0.06)';
      c2d.beginPath();
      g.path.forEach((p, i) => {
        const q = toCss(p);
        if (i === 0) c2d.moveTo(q.x, q.y);
        else c2d.lineTo(q.x, q.y);
      });
      c2d.closePath();
      c2d.fill();
      c2d.stroke();
      c2d.restore();
    } else if (g?.kind === 'erase') {
      const q = toCss(g.at);
      c2d.save();
      c2d.strokeStyle = 'rgba(60, 50, 80, 0.55)';
      c2d.fillStyle = 'rgba(255, 255, 255, 0.35)';
      c2d.lineWidth = 1;
      c2d.beginPath();
      c2d.arc(q.x, q.y, ctx.settings.eraser.size, 0, Math.PI * 2);
      c2d.fill();
      c2d.stroke();
      c2d.restore();
    }

    const box = selectionCss();
    if (box && g?.kind !== 'lasso') {
      c2d.save();
      c2d.setLineDash([6, 4]);
      c2d.strokeStyle = tint;
      c2d.lineWidth = 1.5;
      c2d.strokeRect(box.l, box.t, box.r - box.l, box.b - box.t);
      c2d.setLineDash([]);
      c2d.fillStyle = '#fff';
      c2d.beginPath();
      c2d.arc(box.r, box.b, 7, 0, Math.PI * 2);
      c2d.fill();
      c2d.stroke();
      c2d.restore();
    }
  };

  const schedulePaint = () => {
    if (!frame.current) frame.current = requestAnimationFrame(paintLive);
  };

  // A seleção muda (ou some): redesenha a camada viva e reposiciona o balão da seleção.
  const [, bump] = useState(0);
  const hasSelection = !!selectionHere;
  useEffect(() => {
    schedulePaint();
    if (!hasSelection) return;
    return ink.subscribePage(index, () => {
      schedulePaint();
      bump((n) => n + 1);
    });
  });

  // ---------------------------------------------------------- formas e fita

  const makeShape = (from: Pt, to: Pt): ShapeAnnotation => {
    const kind = ctx.settings.shape.kind;
    const preset = ctx.preset!;
    let points: Pt[];
    if (kind === 'triangle') {
      const x0 = Math.min(from.x, to.x);
      const x1 = Math.max(from.x, to.x);
      const y0 = Math.min(from.y, to.y);
      const y1 = Math.max(from.y, to.y);
      points = [
        { x: (x0 + x1) / 2, y: y1 },
        { x: x0, y: y0 },
        { x: x1, y: y0 },
      ];
    } else points = [from, to];
    return {
      id: newId(),
      page: index,
      kind: 'shape',
      shape: kind,
      tool: 'pen',
      color: preset.color,
      width: preset.width,
      points,
      fill: ctx.settings.shape.fill,
      createdAt: Date.now(),
    };
  };

  const makeTape = (from: Pt, to: Pt) => ({
    id: newId(),
    page: index,
    kind: 'tape' as const,
    color: ctx.preset!.color,
    width: ctx.preset!.width,
    points: [from, to] as [Pt, Pt],
    createdAt: Date.now(),
  });

  // ---------------------------------------------------------- entrada

  const drawingInput = (e: React.PointerEvent) => e.pointerType === 'pen' || e.pointerType === 'mouse' || (ctx.fingerDraw && e.pointerType === 'touch');

  const local = (e: PointerEvent | React.PointerEvent) => {
    const rect = liveRef.current!.getBoundingClientRect();
    // Durante a pinça o elemento pode estar esticado; corrige pela proporção real.
    return { x: ((e.clientX - rect.left) * cssW) / rect.width, y: ((e.clientY - rect.top) * cssH) / rect.height };
  };

  const tapeAt = (p: Pt) => {
    const r = 4 / scale;
    return ink.forPage(index).find((a) => a.kind === 'tape' && hitTest(a, p, r));
  };

  const textAt = (p: Pt) => ink.forPage(index).find((a): a is TextAnnotation => a.kind === 'text' && hitTest(a, p, 2 / scale));

  const eraseAt = (g: Extract<Gesture, { kind: 'erase' }>, p: Pt) => {
    const r = ctx.settings.eraser.size / scale;
    const onlyHighlighter = ctx.settings.eraser.highlighterOnly;
    for (const a of ink.forPage(index)) {
      if (onlyHighlighter && !(a.kind === 'ink' && a.tool === 'highlighter')) continue;
      if (!hitTest(a, p, r)) continue;
      if (ctx.settings.eraser.mode === 'area' && a.kind === 'ink') {
        const pieces = eraseInkArea(a, p, r, newId);
        if (pieces) g.batch.replace([a.id], pieces);
      } else g.batch.replace([a.id], []);
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!vp || gesture.current) return;
    const p = toPdf(local(e));
    if (!drawingInput(e)) {
      // Dedo: só um toque rápido na fita (para mostrar/esconder); o resto rola a página.
      if (tapeAt(p)) gesture.current = { kind: 'tap', id: e.pointerId, at: p, start: performance.now() };
      return;
    }
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ponteiro já encerrado */
    }
    const tool = ctx.tool;
    const id = e.pointerId;

    // Com uma seleção nesta página: arrastar move, a alça redimensiona, fora dela desfaz.
    if (selectionHere) {
      const box = selectionCss();
      const css = local(e);
      if (box) {
        const originals = selectionHere.ids.map((i) => ink.get(i)).filter((a): a is Annotation => !!a);
        if (Math.hypot(css.x - box.r, css.y - box.b) < 22) {
          const b = selectionBounds()!;
          gesture.current = { kind: 'resize', id, anchor: { x: b[0], y: b[3] }, from: p, originals, batch: ink.batch() };
          return;
        }
        if (css.x >= box.l && css.x <= box.r && css.y >= box.t && css.y <= box.b) {
          gesture.current = { kind: 'move', id, from: p, originals, batch: ink.batch() };
          return;
        }
      }
      ctx.setSelection(null);
      if (tool !== 'lasso') return;
    } else if (ctx.selection) ctx.setSelection(null);

    if (ctx.editing) {
      ctx.setEditing(null);
      return;
    }

    switch (tool) {
      case 'pen':
      case 'pencil':
      case 'highlighter': {
        const smoother = new Streamliner(ctx.settings.smoothing, 0.6);
        const first = smoother.push({ ...local(e), pressure: e.pressure || 0.5 })!;
        const now = performance.now();
        const g: Gesture = {
          kind: 'ink',
          id,
          points: [{ ...toPdf(first), pressure: first.pressure }],
          smoother,
          start: now,
          lastMove: now,
          anchor: local(e),
          holdTimer: 0,
          shape: null,
        };
        gesture.current = g;
        armHold(g);
        break;
      }
      case 'shape':
        gesture.current = { kind: 'shape', id, from: p, to: p };
        break;
      case 'tape': {
        const hit = tapeAt(p);
        if (hit) gesture.current = { kind: 'tap', id, at: p, start: performance.now() };
        else gesture.current = { kind: 'tape', id, from: p, to: p };
        break;
      }
      case 'eraser': {
        const g: Gesture = { kind: 'erase', id, at: p, batch: ink.batch() };
        gesture.current = g;
        eraseAt(g, p);
        break;
      }
      case 'lasso':
        gesture.current = { kind: 'lasso', id, path: [p] };
        break;
      case 'text':
        gesture.current = { kind: 'tap', id, at: p, start: performance.now() };
        break;
    }
    schedulePaint();
  };

  /** Segurar a caneta parada no fim do traço: vira forma certinha. */
  const armHold = (g: Extract<Gesture, { kind: 'ink' }>) => {
    window.clearTimeout(g.holdTimer);
    if (!ctx.settings.holdToShape || ctx.tool === 'highlighter') return;
    g.holdTimer = window.setTimeout(() => {
      if (gesture.current !== g || g.points.length < 4) return;
      const rec = recognizeShape(g.points);
      if (!rec || !ctx.preset) return;
      g.shape = {
        id: newId(),
        page: index,
        kind: 'shape',
        shape: rec.shape,
        tool: ctx.tool as ShapeAnnotation['tool'],
        color: ctx.preset.color,
        width: ctx.preset.width,
        points: rec.points,
        fill: false,
        createdAt: Date.now(),
      };
      schedulePaint();
    }, HOLD_MS);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId || !vp) return;
    if (g.kind === 'tap') {
      if (Math.hypot(toPdf(local(e)).x - g.at.x, toPdf(local(e)).y - g.at.y) * scale > 8) gesture.current = null;
      return;
    }
    e.preventDefault();
    const native = e.nativeEvent;
    const coalesced = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [];
    const events = coalesced.length ? coalesced : [native];
    switch (g.kind) {
      case 'ink': {
        if (g.shape) {
          // Forma reconhecida: a ponta da caneta ajusta o tamanho.
          const p = toPdf(local(native));
          if (g.shape.shape === 'line' || g.shape.shape === 'rect' || g.shape.shape === 'ellipse') {
            g.shape = { ...g.shape, points: [g.shape.points[0], p] };
          }
          break;
        }
        for (const ev of events) {
          const s = g.smoother.push({ ...local(ev), pressure: ev.pressure || 0.5 });
          if (s) g.points.push({ ...toPdf(s), pressure: s.pressure });
        }
        const css = local(native);
        if (Math.hypot(css.x - g.anchor.x, css.y - g.anchor.y) > 3) {
          g.anchor = css;
          armHold(g);
        }
        break;
      }
      case 'shape':
      case 'tape': {
        let to = toPdf(local(native));
        if (g.kind === 'tape' && Math.abs(to.y - g.from.y) < 8 / scale) to = { x: to.x, y: g.from.y };
        g.to = to;
        break;
      }
      case 'erase':
        for (const ev of events) {
          const p = toPdf(local(ev));
          // Movimento rápido: apaga também no caminho entre um ponto e o próximo.
          const step = Math.max(1, ctx.settings.eraser.size / scale / 2);
          const n = Math.min(40, Math.ceil(Math.hypot(p.x - g.at.x, p.y - g.at.y) / step));
          for (let i = 1; i <= n; i++) eraseAt(g, { x: g.at.x + ((p.x - g.at.x) * i) / n, y: g.at.y + ((p.y - g.at.y) * i) / n });
          g.at = p;
        }
        break;
      case 'lasso':
        g.path.push(toPdf(local(native)));
        break;
      case 'move': {
        const p = toPdf(local(native));
        const dx = p.x - g.from.x;
        const dy = p.y - g.from.y;
        g.batch.replace(
          g.originals.map((a) => a.id),
          g.originals.map((a) => mapAnnotation(a, (q) => ({ x: q.x + dx, y: q.y + dy }))),
        );
        break;
      }
      case 'resize': {
        const p = toPdf(local(native));
        const d0 = Math.hypot(g.from.x - g.anchor.x, g.from.y - g.anchor.y);
        const d1 = Math.hypot(p.x - g.anchor.x, p.y - g.anchor.y);
        const s = Math.max(0.15, Math.min(8, d0 > 0 ? d1 / d0 : 1));
        const f = (q: Pt) => ({ x: g.anchor.x + (q.x - g.anchor.x) * s, y: g.anchor.y + (q.y - g.anchor.y) * s });
        g.batch.replace(
          g.originals.map((a) => a.id),
          g.originals.map((a) => mapAnnotation(a, f, s)),
        );
        break;
      }
    }
    schedulePaint();
  };

  const finish = async (e: React.PointerEvent<HTMLCanvasElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    const preset = ctx.preset;
    switch (g.kind) {
      case 'tap': {
        const quick = performance.now() - g.start < 500;
        if (!quick) break;
        const tape = tapeAt(g.at);
        if (tape) {
          ctx.toggleTape(tape.id, index);
          break;
        }
        if (ctx.tool === 'text' && drawingInput(e)) {
          const hit = textAt(g.at);
          ctx.setEditing(hit ? { page: index, id: hit.id } : { page: index, at: g.at });
        }
        break;
      }
      case 'ink': {
        window.clearTimeout(g.holdTimer);
        if (g.shape) {
          ink.add(g.shape);
          break;
        }
        const tail = g.smoother.end();
        if (tail) g.points.push({ ...toPdf(tail), pressure: tail.pressure });
        if (!preset) break;
        const duration = performance.now() - g.start;
        // Toque rápido sobre uma fita: abre/fecha a fita em vez de fazer um ponto.
        const span = g.points.reduce((m, p) => Math.max(m, Math.hypot(p.x - g.points[0].x, p.y - g.points[0].y)), 0);
        if (span * scale < 4 && duration < 350) {
          const tape = tapeAt(g.points[0]);
          if (tape) {
            ctx.toggleTape(tape.id, index);
            break;
          }
        }
        // Rabisco por cima: apaga o que estiver embaixo.
        if (ctx.settings.scribbleErase && ctx.tool !== 'highlighter' && isScribble(g.points, duration)) {
          const hits = hitByScribble(ink.forPage(index), g.points, 2);
          if (hits.length) {
            ink.remove(hits);
            break;
          }
        }
        let stroke: InkAnnotation = {
          id: newId(),
          page: index,
          kind: 'ink',
          tool: ctx.tool as InkAnnotation['tool'],
          color: preset.color,
          width: preset.width,
          points: g.points,
          createdAt: Date.now(),
        };
        if (ctx.tool === 'highlighter' && ctx.settings.snapHighlighter && page) {
          textLines.current ??= page.getTextContent().then((t) => textLineBoxes(t.items), () => []);
          const snapped = snapHighlight(g.points, await textLines.current);
          if (snapped) {
            stroke = { ...stroke, width: snapped.width, points: snapped.points.map((p) => ({ ...p, pressure: 0.5 })) };
          }
        }
        ink.add(stroke);
        break;
      }
      case 'shape': {
        if (Math.hypot(g.to.x - g.from.x, g.to.y - g.from.y) * scale > 4) ink.add(makeShape(g.from, g.to));
        break;
      }
      case 'tape': {
        if (Math.hypot(g.to.x - g.from.x, g.to.y - g.from.y) * scale > 6) ink.add(makeTape(g.from, g.to));
        break;
      }
      case 'erase':
      case 'move':
      case 'resize':
        g.batch.commit();
        break;
      case 'lasso': {
        const ids = selectWithLasso(ink.forPage(index), g.path);
        ctx.setSelection(ids.length ? { page: index, ids } : null);
        break;
      }
    }
    schedulePaint();
  };

  // ---------------------------------------------------------- seleção e texto

  const box = selectionHere ? selectionCss() : null;
  const recolor = (color: string) => {
    if (!selectionHere) return;
    const anns = selectionHere.ids.map((id) => ink.get(id)).filter((a): a is Annotation => !!a);
    ink.replace(
      anns.map((a) => a.id),
      anns.map((a) => ({ ...a, color })),
    );
  };

  const paperClass = paper === 'claro' ? 'page' : `page paper-${paper}`;

  return (
    <div ref={holderRef} className={paperClass} style={{ top, left, width: cssW, height: cssH }} aria-label={`Página ${index + 1}`} data-page={index}>
      <canvas ref={inkRef} className="page-ink" />
      <canvas
        ref={liveRef}
        className={ctx.fingerDraw ? 'page-live finger-draw' : 'page-live'}
        data-tool={ctx.tool}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => void finish(e)}
        onPointerCancel={(e) => void finish(e)}
      />
      {box && (
        <div className="selection-bar" style={{ left: Math.max(0, (box.l + box.r) / 2), top: Math.max(0, box.t - 50) }}>
          {(ctx.settings.presets.pen.colors ?? []).map((c) => (
            <button key={c} className="swatch small" style={{ background: c }} onClick={() => recolor(c)} aria-label="Mudar cor" />
          ))}
          <span className="bar-divider" />
          <button
            className="selection-action"
            onClick={() => {
              ink.remove(selectionHere!.ids);
              ctx.setSelection(null);
            }}
          >
            Apagar
          </button>
        </div>
      )}
      {ctx.editing?.page === index && vp && (
        <TextEditor
          key={ctx.editing.id ?? `${ctx.editing.at?.x},${ctx.editing.at?.y}`}
          edit={ctx.editing}
          ink={ink}
          index={index}
          scale={scale}
          toCss={toCss}
          preset={ctx.settings.presets.text}
          pageWidth={size.width}
          onDone={() => ctx.setEditing(null)}
        />
      )}
    </div>
  );
}

function TextEditor({
  edit,
  ink,
  index,
  scale,
  toCss,
  preset,
  pageWidth,
  onDone,
}: {
  edit: TextEdit;
  ink: DocumentStore;
  index: number;
  scale: number;
  toCss: (p: Pt) => Pt;
  preset: Preset;
  pageWidth: number;
  onDone: () => void;
}) {
  const existing = edit.id ? (ink.get(edit.id) as TextAnnotation | undefined) : undefined;
  const [text, setText] = useState(existing ? existing.lines.join('\n') : '');
  const ref = useRef<HTMLTextAreaElement>(null);
  const width = Math.min(TEXT_BOX_WIDTH, pageWidth - 20);
  const base = existing ?? {
    // Caixa nova perto da borda direita: recua para caber na página.
    x: Math.max(10, Math.min(edit.at!.x, pageWidth - width - 10)),
    y: edit.at!.y + preset.width * 0.6,
    width,
    fontSize: preset.width,
    color: preset.color,
  };
  const pos = toCss({ x: base.x, y: base.y });
  const done = useRef(false);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  const textRef = useRef(text);
  textRef.current = text;

  /** Grava o texto (sem fechar). Também roda se a caixa sumir de repente. */
  const save = () => {
    if (done.current) return;
    const clean = textRef.current.replace(/\s+$/, '');
    if (existing) {
      if (clean === existing.lines.join('\n')) return;
      done.current = true;
      if (!clean) ink.remove([existing.id]);
      else ink.replace([existing.id], [{ ...existing, lines: wrapText(clean, existing.fontSize, existing.width) }]);
    } else if (clean) {
      done.current = true;
      ink.add({
        id: newId(),
        page: index,
        kind: 'text',
        x: base.x,
        y: base.y,
        width: base.width,
        fontSize: base.fontSize,
        color: base.color,
        lines: wrapText(clean, base.fontSize, base.width),
        createdAt: Date.now(),
      });
    }
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => () => saveRef.current(), []);

  const commit = () => {
    save();
    onDone();
  };

  return (
    <textarea
      ref={ref}
      className="text-editor"
      style={{
        left: pos.x,
        top: pos.y,
        width: base.width * scale + 8,
        fontSize: base.fontSize * scale,
        color: base.color,
      }}
      value={text}
      rows={Math.max(1, text.split('\n').length)}
      placeholder="Escreva aqui"
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Escape') commit();
      }}
    />
  );
}

export const PdfPage = memo(PdfPageImpl);
