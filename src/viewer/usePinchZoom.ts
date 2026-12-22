/** Toques do leitor: pinça e toque duplo para zoom, desfazer/refazer, tela cheia e travas da caneta. */
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

import { activity } from './activity';

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 6;
/** Zoom do toque duplo. */
const DOUBLE_TAP_ZOOM = 2;
/** Movimento (em pixels) para dois dedos virarem pinça: um toque de desfazer não mexe na página. */
const PINCH_SLOP = 8;
const TAP_MS = 250;
const DOUBLE_TAP_MS = 300;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

type Options = {
  scrollRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  /** Rolagem a aplicar quando o novo zoom estiver em vigor. */
  pendingScroll: RefObject<{ left: number; top: number } | null>;
  afterZoom: RefObject<(() => void) | null>;
  layout: { contentW: number; contentH: number } | null;
  zoom: number;
  setZoom: (z: number) => void;
  fingerDraw: boolean;
  /** A caneta não escreve neste PDF: ela rola como um dedo. */
  readOnly: boolean;
  /** Toque simples com um dedo (tela cheia). */
  onTap: () => void;
  undo: boolean;
  redo: boolean;
  onUndo: () => void;
  onRedo: () => void;
};

type Pinch = {
  active: boolean;
  d0: number;
  /** Centro dos dedos no começo. */
  m0: { x: number; y: number };
  /** Ponto fixo: na área de rolagem e no conteúdo. */
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  k: number;
  tx: number;
  ty: number;
  pages: HTMLElement[];
  frame: number;
};

export function usePinchZoom(options: Options) {
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });
  const ready = !!options.layout;

  useEffect(() => {
    const el = latest.current.scrollRef.current;
    const content = latest.current.contentRef.current;
    if (!ready || !el || !content) return;
    let pinch: Pinch | null = null;
    /** Terminando o zoom (animação curta até a posição final). */
    let settling = 0;
    let commitNow: (() => void) | null = null;
    let tap: { start: number; count: number; x: number; y: number; moved: boolean; single: boolean } | null = null;
    let lastTap: { t: number; x: number; y: number } | null = null;
    let tapTimer = 0;
    let fingersDown = 0;

    const isStylus = (t: Touch) => !latest.current.readOnly && (t as Touch & { touchType?: string }).touchType === 'stylus';
    const fingers = (e: TouchEvent) => Array.from(e.touches).filter((t) => !isStylus(t));
    const center = (ts: Touch[]) => ({
      x: ts.reduce((s, t) => s + t.clientX, 0) / ts.length,
      y: ts.reduce((s, t) => s + t.clientY, 0) / ts.length,
    });
    const spread = (ts: Touch[]) => Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY);

    const pinchAt = (x: number, y: number, d0: number): Pinch => {
      const rect = el.getBoundingClientRect();
      const fx = x - rect.left;
      const fy = y - rect.top;
      return {
        active: false,
        d0,
        m0: { x, y },
        fx,
        fy,
        cx: el.scrollLeft + fx - content.offsetLeft,
        cy: el.scrollTop + fy - content.offsetTop,
        k: 1,
        tx: 0,
        ty: 0,
        pages: [],
        frame: 0,
      };
    };

    /** Estica só as páginas que estão montadas (camadas pequenas), não o documento inteiro. */
    const activate = (p: Pinch) => {
      p.active = true;
      p.pages = Array.from(content.querySelectorAll<HTMLElement>('.page'));
      const origins = p.pages.map((pg) => `${p.cx - pg.offsetLeft}px ${p.cy - pg.offsetTop}px`);
      p.pages.forEach((pg, i) => (pg.style.transformOrigin = origins[i]));
      content.classList.add('pinching');
      activity.setPinching(true);
    };
    const paint = (p: Pinch) => {
      p.frame = 0;
      const t = `translate(${p.tx}px, ${p.ty}px) scale(${p.k})`;
      for (const pg of p.pages) pg.style.transform = t;
    };
    const release = (p: Pinch) => {
      for (const pg of p.pages) {
        pg.style.transform = '';
        pg.style.transformOrigin = '';
      }
      content.classList.remove('pinching');
    };

    /** Leva a página até o zoom final (dentro das bordas) e só então troca o layout. */
    const settle = (p: Pinch, wantedK: number, ms: number) => {
      const { layout, zoom, pendingScroll, afterZoom, setZoom } = latest.current;
      if (p.frame) cancelAnimationFrame(p.frame);
      if (!layout) {
        release(p);
        activity.setPinching(false);
        return;
      }
      let next = clamp(zoom * wantedK, MIN_ZOOM, MAX_ZOOM);
      if (Math.abs(next - 1) < 0.04) next = 1;
      const k = next / zoom;
      const w = layout.contentW * k;
      const h = layout.contentH * k;
      const pad = content.offsetTop;
      const below = Math.max(0, el.scrollHeight - pad - layout.contentH);
      const side = Math.max(0, (el.clientWidth - w) / 2);
      const left = clamp(p.cx * k + side - (p.fx + p.tx), 0, Math.max(0, w - el.clientWidth));
      const top = clamp(p.cy * k + pad - (p.fy + p.ty), 0, Math.max(0, pad + h + Math.min(below, 120) - el.clientHeight));
      const from = { k: p.k, tx: p.tx, ty: p.ty };
      const to = { k, tx: p.cx * k + side - left - p.fx, ty: p.cy * k + pad - top - p.fy };

      const commit = () => {
        settling = 0;
        commitNow = null;
        // As páginas continuam esticadas até o novo zoom estar no lugar (sem piscar).
        if (next !== zoom) {
          pendingScroll.current = { left, top };
          afterZoom.current = () => release(p);
          setZoom(next);
        } else {
          release(p);
          el.scrollLeft = left;
          el.scrollTop = top;
        }
        activity.setPinching(false);
      };
      const far = Math.abs(to.tx - from.tx) + Math.abs(to.ty - from.ty) > 1.5 || Math.abs(to.k / from.k - 1) > 0.003;
      if (!far || !ms) return commit();
      commitNow = commit;
      const t0 = performance.now();
      const step = (now: number) => {
        const t = clamp((now - t0) / ms, 0, 1);
        const s = 1 - (1 - t) ** 3;
        p.k = from.k + (to.k - from.k) * s;
        p.tx = from.tx + (to.tx - from.tx) * s;
        p.ty = from.ty + (to.ty - from.ty) * s;
        paint(p);
        if (t < 1) settling = requestAnimationFrame(step);
        else commit();
      };
      settling = requestAnimationFrame(step);
    };

    const onStart = (e: TouchEvent) => {
      const touches = Array.from(e.touches);
      const mine = fingers(e);
      fingersDown = mine.length;
      if (mine.length !== touches.length || activity.isPenDown() || settling) {
        // Caneta na tela: nada rola, e o iPad não transforma a escrita em texto.
        const drawingFinger = activity.isPenDown() && latest.current.fingerDraw && mine.length === touches.length;
        e.preventDefault();
        tap = null;
        if (!drawingFinger) return;
      }
      const c = center(mine);
      if (!tap || mine.length === 1) {
        const big = Math.max(mine[0].radiusX ?? 0, mine[0].radiusY ?? 0) > 32;
        // Palma, toque que só parou a rolagem ou logo depois de escrever não contam.
        const single = !latest.current.fingerDraw && !big && !activity.busy() && !activity.scrolledRecently(120);
        tap = { start: performance.now(), count: mine.length, x: c.x, y: c.y, moved: false, single };
      } else {
        tap.count = Math.max(tap.count, mine.length);
        tap.x = c.x;
        tap.y = c.y;
      }
      if (latest.current.fingerDraw && mine.length === 1) {
        e.preventDefault();
        return;
      }
      if (mine.length === 2) {
        e.preventDefault();
        if (latest.current.fingerDraw) activity.cancelFinger();
        pinch = pinchAt(c.x, c.y, spread(mine));
      } else if (pinch && !pinch.active) pinch = null;
    };

    const onMove = (e: TouchEvent) => {
      const mine = fingers(e);
      if (mine.length !== e.touches.length || activity.isPenDown() || settling || (latest.current.fingerDraw && mine.length === 1)) {
        e.preventDefault();
        return;
      }
      if (tap && !tap.moved) {
        const c = center(mine);
        if (Math.hypot(c.x - tap.x, c.y - tap.y) > (tap.count === 1 ? 8 : 14)) tap.moved = true;
      }
      if (!pinch || mine.length !== 2) return;
      e.preventDefault();
      const p = pinch;
      const m = center(mine);
      const d = spread(mine);
      if (!p.active) {
        if (Math.abs(d - p.d0) < PINCH_SLOP && Math.hypot(m.x - p.m0.x, m.y - p.m0.y) < PINCH_SLOP) return;
        // Começa daqui, sem o salto da folga.
        pinch = pinchAt(m.x, m.y, d);
        activate(pinch);
        if (tap) tap.moved = true;
        return;
      }
      const { zoom } = latest.current;
      p.k = clamp(zoom * (d / p.d0), MIN_ZOOM, MAX_ZOOM) / zoom;
      p.tx = m.x - p.m0.x;
      p.ty = m.y - p.m0.y;
      if (!p.frame) p.frame = requestAnimationFrame(() => paint(p));
    };

    const singleTap = (x: number, y: number) => {
      const now = performance.now();
      window.clearTimeout(tapTimer);
      if (lastTap && now - lastTap.t < DOUBLE_TAP_MS + TAP_MS && Math.hypot(x - lastTap.x, y - lastTap.y) < 44) {
        lastTap = null;
        const p = pinchAt(x, y, 1);
        activate(p);
        const { zoom } = latest.current;
        settle(p, (Math.abs(zoom - 1) > 0.05 ? 1 : DOUBLE_TAP_ZOOM) / zoom, 220);
        return;
      }
      lastTap = { t: now, x, y };
      tapTimer = window.setTimeout(() => {
        lastTap = null;
        latest.current.onTap();
      }, DOUBLE_TAP_MS);
    };

    const onEnd = (e: TouchEvent) => {
      const left = fingers(e).length;
      fingersDown = left;
      if (e.touches.length === 0 && tap) {
        const t = tap;
        tap = null;
        const quick = e.type === 'touchend' && !t.moved && performance.now() - t.start < (t.count === 1 ? TAP_MS : 320);
        const { undo, redo, onUndo, onRedo } = latest.current;
        if (quick && t.count === 1 && t.single) singleTap(t.x, t.y);
        if (quick && t.count === 2 && undo) onUndo();
        if (quick && t.count === 3 && redo) onRedo();
      }
      if (!pinch || left >= 2) return;
      const p = pinch;
      pinch = null;
      if (p.active) settle(p, p.k, 130);
    };

    // A caneta tem a vez: esquece toques da palma e trava a rolagem que ela tenha começado.
    const offPen = activity.onPen((down) => {
      if (down) {
        window.clearTimeout(tapTimer);
        tap = lastTap = null;
        if (pinch && !pinch.active) pinch = null;
        if (fingersDown > 0 && !latest.current.fingerDraw) el.classList.add('pen-lock');
      } else el.classList.remove('pen-lock');
    });

    // App escondido no meio da pinça: conclui já (as animações param e o fim dos toques pode não vir).
    const offInterrupt = activity.onInterrupt(() => {
      window.clearTimeout(tapTimer);
      tap = lastTap = null;
      fingersDown = 0;
      const p = pinch;
      pinch = null;
      if (settling) {
        cancelAnimationFrame(settling);
        commitNow?.();
      } else if (p?.active) settle(p, p.k, 0);
    });

    el.addEventListener('touchstart', onStart, { passive: false });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    // Gestos próprios do Safari (zoom da página inteira) ficam desligados.
    const stopGesture = (e: Event) => e.preventDefault();
    el.addEventListener('gesturestart', stopGesture);
    return () => {
      offPen();
      offInterrupt();
      window.clearTimeout(tapTimer);
      if (settling) cancelAnimationFrame(settling);
      if (settling || pinch?.active) activity.setPinching(false);
      el.classList.remove('pen-lock');
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
      el.removeEventListener('gesturestart', stopGesture);
    };
  }, [ready]);
}
