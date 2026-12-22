/** Toque longo num botão. Depois dele, o toque comum não conta. */
import { useRef, type MouseEvent, type PointerEvent } from 'react';

const HOLD_MS = 450;
const SLOP = 10;

export function useHold(onHold: (el: HTMLElement) => void) {
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  const held = useRef(false);
  const cancel = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      cancel();
      held.current = false;
      const el = e.currentTarget;
      const timer = window.setTimeout(() => {
        held.current = true;
        press.current = null;
        onHold(el);
      }, HOLD_MS);
      press.current = { timer, x: e.clientX, y: e.clientY };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const p = press.current;
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onContextMenu: (e: MouseEvent<HTMLElement>) => e.preventDefault(),
    onClickCapture: (e: MouseEvent<HTMLElement>) => {
      if (!held.current) return;
      held.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
