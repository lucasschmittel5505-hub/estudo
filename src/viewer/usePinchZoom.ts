/** Pinça para zoom, toques de desfazer/refazer e travas de toque do leitor. */
import { useEffect, type RefObject } from 'react';

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 6;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

type Options = {
  scrollRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  /** Rolagem a aplicar quando o novo zoom estiver em vigor. */
  pendingScroll: RefObject<{ left: number; top: number } | null>;
  afterZoom: RefObject<(() => void) | null>;
  layout: { contentW: number } | null;
  zoom: number;
  setZoom: (z: number) => void;
  setPinching: (v: boolean) => void;
  fingerDraw: boolean;
  gestureOpts: { undo: boolean; redo: boolean; onUndo: () => void; onRedo: () => void };
};

export function usePinchZoom({ scrollRef, contentRef, pendingScroll, afterZoom, layout, zoom, setZoom, setPinching, fingerDraw, gestureOpts }: Options) {
  // Pinça para zoom e travas de toque (caneta não rola a página).
  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content || !layout) return;
    type Pinch = {
      d0: number;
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
    let pinch: Pinch | null = null;
    // Toque rápido com dois dedos (desfazer) ou três (refazer).
    let tap: { start: number; count: number; x: number; y: number; moved: boolean } | null = null;
    const center = (ts: Touch[]) => ({
      x: ts.reduce((s, t) => s + t.clientX, 0) / ts.length,
      y: ts.reduce((s, t) => s + t.clientY, 0) / ts.length,
    });
    const isStylus = (t: Touch) => (t as Touch & { touchType?: string }).touchType === 'stylus';
    const mid = (a: Touch, b: Touch) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });

    // Durante a pinça, estica só as páginas que estão na tela (camadas pequenas),
    // em vez do documento inteiro, e aplica uma vez por quadro da tela.
    const paint = () => {
      if (!pinch) return;
      pinch.frame = 0;
      const t = `translate(${pinch.tx}px, ${pinch.ty}px) scale(${pinch.k})`;
      for (const pg of pinch.pages) pg.style.transform = t;
    };

    const onStart = (e: TouchEvent) => {
      const touches = Array.from(e.touches);
      if (!touches.some(isStylus)) {
        const c = center(touches);
        if (!tap || touches.length === 1) tap = { start: performance.now(), count: touches.length, x: c.x, y: c.y, moved: false };
        else tap.count = Math.max(tap.count, touches.length);
      }
      if (touches.some(isStylus)) {
        e.preventDefault();
        return;
      }
      if (fingerDraw && touches.length === 1) {
        e.preventDefault();
        return;
      }
      if (touches.length === 2) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const m = mid(touches[0], touches[1]);
        const fx = m.x - rect.left;
        const fy = m.y - rect.top;
        const cx = el.scrollLeft + fx - content.offsetLeft;
        const cy = el.scrollTop + fy;
        const pages = Array.from(content.querySelectorAll<HTMLElement>('.page'));
        for (const pg of pages) pg.style.transformOrigin = `${cx - pg.offsetLeft}px ${cy - pg.offsetTop}px`;
        content.classList.add('pinching');
        pinch = {
          d0: Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY),
          fx,
          fy,
          cx,
          cy,
          k: 1,
          tx: 0,
          ty: 0,
          pages,
          frame: 0,
        };
        setPinching(true);
      }
    };
    const onMove = (e: TouchEvent) => {
      const touches = Array.from(e.touches);
      if (touches.some(isStylus) || (fingerDraw && touches.length === 1)) {
        e.preventDefault();
        return;
      }
      if (tap && !tap.moved) {
        const c = center(touches);
        if (Math.hypot(c.x - tap.x, c.y - tap.y) > 14) tap.moved = true;
      }
      if (!pinch || touches.length !== 2) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const m = mid(touches[0], touches[1]);
      const d = Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
      pinch.k = clamp(zoom * (d / pinch.d0), MIN_ZOOM, MAX_ZOOM) / zoom;
      pinch.tx = m.x - rect.left - pinch.fx;
      pinch.ty = m.y - rect.top - pinch.fy;
      if (!pinch.frame) pinch.frame = requestAnimationFrame(paint);
    };
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length === 0 && tap) {
        const t = tap;
        tap = null;
        const still = !t.moved && (!pinch || Math.abs(pinch.k - 1) < 0.04);
        if (still && performance.now() - t.start < 320) {
          if (t.count === 2 && gestureOpts.undo) gestureOpts.onUndo();
          if (t.count === 3 && gestureOpts.redo) gestureOpts.onRedo();
        }
      }
      if (!pinch || e.touches.length >= 2) return;
      const p = pinch;
      pinch = null;
      if (p.frame) cancelAnimationFrame(p.frame);
      // As páginas continuam esticadas até o novo zoom estar desenhado (sem piscar).
      afterZoom.current = () => {
        for (const pg of p.pages) {
          pg.style.transform = '';
          pg.style.transformOrigin = '';
        }
        content.classList.remove('pinching');
      };
      const newZoom = zoom * p.k;
      const newContentW = layout.contentW * p.k;
      const ml = Math.max(0, (el.clientWidth - newContentW) / 2);
      pendingScroll.current = {
        left: Math.max(0, p.cx * p.k + ml - (p.fx + p.tx)),
        top: Math.max(0, p.cy * p.k - (p.fy + p.ty)),
      };
      setPinching(false);
      if (Math.abs(p.k - 1) > 0.001) setZoom(newZoom);
      else {
        pendingScroll.current = null;
        afterZoom.current?.();
        afterZoom.current = null;
      }
    };
    el.addEventListener('touchstart', onStart, { passive: false });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    // Gestos próprios do Safari (zoom da página inteira) ficam desligados.
    const stopGesture = (e: Event) => e.preventDefault();
    el.addEventListener('gesturestart', stopGesture);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
      el.removeEventListener('gesturestart', stopGesture);
    };
  }, [layout, zoom, fingerDraw, gestureOpts]);
}
