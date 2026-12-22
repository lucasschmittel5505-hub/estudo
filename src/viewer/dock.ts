/**
 * Arrastar a barra de ferramentas e encaixá-la nas bordas e nos cantos.
 *
 * O lugar é só uma classe de CSS (dock-top, dock-left...), então vale para qualquer tamanho
 * de tela e ao girar. Durante o arrasto a barra anda por transform, sem o React.
 */
import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';

import { updateSettings, type Dock } from '../settings/settings';

export const isVertical = (dock: Dock) => dock === 'left' || dock === 'right';

/** Encaixe para um ponto da tela (0 a 1 em cada eixo): cantos, bordas e, no meio, a borda mais perto. */
export function dockAt(u: number, v: number): Dock {
  const col = u < 0.28 ? 'left' : u > 0.72 ? 'right' : null;
  const row = v < 0.25 ? 'top' : v > 0.75 ? 'bottom' : null;
  if (row && col) return `${row}-${col}`;
  if (row ?? col) return (row ?? col)!;
  const x = Math.min(u, 1 - u);
  const y = Math.min(v, 1 - v);
  if (x < y) return u < 0.5 ? 'left' : 'right';
  return v < 0.5 ? 'top' : 'bottom';
}

const KEYS: Record<string, Dock> = { ArrowUp: 'top', ArrowDown: 'bottom', ArrowLeft: 'left', ArrowRight: 'right' };
const EDGE = 6;
const SNAP_MS = 180;

type Drag = { id: number; x: number; y: number; rect: DOMRect; dock: Dock; moved: boolean };

export function useDockDrag(dock: Dock) {
  const bar = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  /** Onde o pegador estava ao soltar: de lá a barra desliza até o encaixe. */
  const from = useRef<{ x: number; y: number } | null>(null);

  const settle = () => {
    const el = bar.current;
    const start = from.current;
    from.current = null;
    if (!el || !start) return;
    el.style.transform = '';
    const r = el.getBoundingClientRect();
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still) return;
    el.animate([{ transform: `translate(${start.x - r.left}px, ${start.y - r.top}px)` }, { transform: 'none' }], {
      duration: SNAP_MS,
      easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)',
    });
  };

  // Lugar novo já no layout: anima a diferença antes de a tela pintar.
  useLayoutEffect(settle, [dock]);

  const showGhost = (to: Dock | null) => {
    const el = ghost.current;
    const d = drag.current;
    if (!el) return;
    if (!to || !d) {
      el.className = 'dock-ghost';
      return;
    }
    const long = Math.max(d.rect.width, d.rect.height);
    const short = Math.min(d.rect.width, d.rect.height);
    el.style.width = `${isVertical(to) ? short : long}px`;
    el.style.height = `${isVertical(to) ? long : short}px`;
    el.className = `dock-ghost on dock dock-${to}`;
  };

  const end = (e: PointerEvent, keep: boolean) => {
    const d = drag.current;
    const el = bar.current;
    if (!d || d.id !== e.pointerId || !el) return;
    showGhost(null);
    drag.current = null;
    el.classList.remove('dragging');
    if (!d.moved) return;
    const r = el.getBoundingClientRect();
    from.current = { x: r.left, y: r.top };
    if (keep && d.dock !== dock) updateSettings({ toolbarDock: d.dock });
    else settle();
  };

  const grip = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (drag.current || !bar.current || e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      bar.current.getAnimations().forEach((a) => a.cancel());
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, rect: bar.current.getBoundingClientRect(), dock, moved: false };
      bar.current.classList.add('dragging');
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const d = drag.current;
      const el = bar.current;
      if (!d || d.id !== e.pointerId || !el) return;
      let dx = e.clientX - d.x;
      let dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 6) return;
      const { rect } = d;
      const w = window.innerWidth;
      const h = window.innerHeight;
      dx = Math.max(EDGE - rect.left, Math.min(w - EDGE - rect.right, dx));
      dy = Math.max(EDGE - rect.top, Math.min(h - EDGE - rect.bottom, dy));
      el.style.transform = `translate(${dx}px, ${dy}px)`;
      const to = dockAt(e.clientX / w, e.clientY / h);
      if (to !== d.dock || !d.moved) showGhost(to);
      d.dock = to;
      d.moved = true;
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => end(e, true),
    onPointerCancel: (e: PointerEvent<HTMLElement>) => end(e, false),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      const to = KEYS[e.key];
      if (!to || !bar.current) return;
      e.preventDefault();
      const r = bar.current.getBoundingClientRect();
      from.current = { x: r.left, y: r.top };
      if (to === dock) settle();
      else updateSettings({ toolbarDock: to });
    },
  };

  return { bar, ghost, grip };
}
