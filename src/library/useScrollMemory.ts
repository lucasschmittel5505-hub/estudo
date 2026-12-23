/** Rolagem e passagem entre os lugares da biblioteca. */
import { useLayoutEffect, useRef, useState } from 'react';

import type { Place } from './model';

/** Onde cada lugar estava rolado. Vale enquanto o app está aberto, inclusive ao sair de um PDF. */
const spots = new Map<string, number>();
let lastPlace: { key: string; depth: number } | null = null;

/** Entrar começa do topo; voltar (de uma pasta ou de um PDF) devolve a rolagem. turn diz para que lado animar. */
export function useScrollMemory(place: Place) {
  const key = place.view === 'folder' ? place.trail.map((c) => c.id).join('/') : place.view;
  const depth = place.view === 'home' ? 0 : place.view === 'folder' ? place.trail.length : 1;
  const ref = useRef<HTMLElement>(null);
  const [now, setNow] = useState(() => ({ key, depth, turn: '' }));
  if (now.key !== key) setNow({ key, depth, turn: depth < now.depth ? 'back' : 'enter' });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (lastPlace && lastPlace.key !== key && lastPlace.depth <= depth) spots.delete(key);
    lastPlace = { key, depth };
    let wanted: number | null = spots.get(key) ?? 0;
    // A lista pode chegar aos poucos: tenta de novo a cada vez que o conteúdo cresce.
    const restore = () => {
      if (wanted === null) return;
      el.scrollTop = wanted;
      if (el.scrollTop >= wanted - 1) wanted = null;
    };
    restore();
    const onScroll = () => {
      if (wanted === null) spots.set(key, el.scrollTop);
    };
    const letGo = () => (wanted = null);
    const ro = new ResizeObserver(restore);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('pointerdown', letGo, { passive: true });
    el.addEventListener('wheel', letGo, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('pointerdown', letGo);
      el.removeEventListener('wheel', letGo);
    };
  }, [key, depth]);

  return { ref, key, turn: now.turn };
}
