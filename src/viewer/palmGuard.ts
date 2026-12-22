/**
 * A mão que escreve esbarra na barra de ferramentas. Um toque ali só vale se parece de
 * propósito: ponta de dedo, um só, e não colado no traço. A caneta e o teclado sempre valem.
 */
import type { PointerEvent, TouchEvent } from 'react';

import { activity } from './activity';
import { FINGER } from './taps';

/** Menos que isto depois de escrever ainda é a mão se ajeitando. */
export const BAR_REST_MS = 700;

export function createPalmGuard(sinceWriting: () => number = activity.sinceWriting) {
  let palm = false;
  const look = (e: TouchEvent) => {
    if (e.nativeEvent.touches.length > 1) palm = true;
    for (const t of Array.from(e.nativeEvent.touches)) if (Math.max(t.radiusX || 0, t.radiusY || 0) > FINGER) palm = true;
  };
  return {
    onPointerDownCapture: (e: PointerEvent) => {
      palm = e.pointerType === 'touch' && (Math.max(e.width || 0, e.height || 0) / 2 > FINGER || sinceWriting() < BAR_REST_MS);
      // Também não arrasta a barra.
      if (palm) e.stopPropagation();
    },
    onTouchStartCapture: look,
    onTouchMoveCapture: look,
    onClickCapture: (e: { stopPropagation: () => void; preventDefault: () => void }) => {
      if (!palm) return;
      palm = false;
      e.stopPropagation();
      e.preventDefault();
    },
  };
}
