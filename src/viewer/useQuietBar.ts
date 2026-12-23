/** A barra de ferramentas clareia enquanto a caneta escreve e volta quando ela para. Fora do React: um traço não espera por isto. */
import { useEffect, type RefObject } from 'react';

import { activity } from './activity';

/** Um toque curto (um ponto, escolher algo) não mexe na barra; entre uma palavra e outra ela não pisca. */
export const QUIET_AFTER_MS = 120;
export const BACK_AFTER_MS = 1100;

export function watchPen(bar: HTMLElement): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const set = (quiet: boolean) => bar.toggleAttribute('data-quiet', quiet);
  const back = () => {
    clearTimeout(timer);
    set(false);
  };
  const stop = activity.onPen((down) => {
    clearTimeout(timer);
    timer = setTimeout(() => set(down), down ? QUIET_AFTER_MS : BACK_AFTER_MS);
  });
  bar.addEventListener('pointerdown', back, true);
  return () => {
    stop();
    back();
    bar.removeEventListener('pointerdown', back, true);
  };
}

export function useQuietBar(ref: RefObject<HTMLElement | null>) {
  useEffect(() => (ref.current ? watchPen(ref.current) : undefined), [ref]);
}
