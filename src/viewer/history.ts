/** Desfazer e refazer pela tela: o que mudou fora da vista é mostrado. */
import type { DocumentStore } from '../annotations/documentStore';
import { annotationBounds, type Annotation, type Bounds } from '../annotations/model';

type Show = (page: number, area: Bounds) => void;
let watcher: { ink: DocumentStore; pages: number; show: Show } | null = null;

/** O leitor aberto diz como levar a tela até a mudança. */
export function watchHistory(ink: DocumentStore, pages: number, show: Show) {
  const mine = { ink, pages, show };
  watcher = mine;
  return () => {
    if (watcher === mine) watcher = null;
  };
}

/** O que há em uma lista e não na outra. */
const difference = (a: Annotation[], b: Annotation[]) => {
  const other = new Set(b);
  return a.filter((x) => !other.has(x));
};

export function stepHistory(ink: DocumentStore, way: 'undo' | 'redo') {
  const w = watcher?.ink === ink ? watcher : null;
  if (!w) return ink[way]();
  const before = Array.from({ length: w.pages }, (_, i) => ink.forPage(i));
  ink[way]();
  for (let i = 0; i < w.pages; i++) {
    const list = ink.forPage(i);
    if (list === before[i]) continue;
    const changed = [...difference(before[i], list), ...difference(list, before[i])];
    if (!changed.length) continue;
    const all = changed.map(annotationBounds);
    w.show(i, [Math.min(...all.map((b) => b[0])), Math.min(...all.map((b) => b[1])), Math.max(...all.map((b) => b[2])), Math.max(...all.map((b) => b[3]))]);
    return;
  }
}
