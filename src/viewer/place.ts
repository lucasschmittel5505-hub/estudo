/** Contas do lugar da leitura: qual página está à vista e como mantê-la ao mudar de tamanho. */
export type Layout = { scale: number; tops: number[]; maxW: number; contentW: number; contentH: number };
/** O que se vê: rolagem, tamanho da área e o respiro do topo (pad), em pixels. */
export type View = { left: number; top: number; w: number; h: number; pad: number };

/** Última página que começa até y (busca binária: roda a cada passo da rolagem). */
export function pageAt(tops: number[], y: number): number {
  let lo = 0;
  let hi = tops.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tops[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** A página que o leitor diz mostrar: a que passa por um terço da tela. Vale no rodapé e na biblioteca. */
export const pageShown = (l: Layout, scrollTop: number, viewH: number) => pageAt(l.tops, (scrollTop + viewH / 3) / l.scale);

const sideOf = (l: Layout, w: number) => Math.max(0, (w - l.contentW) / 2);

/** Rolagem que mantém o ponto do centro da tela depois que o tamanho das páginas ou da tela mudou. */
export function keepCenter(before: Layout, was: View, after: Layout, now: Pick<View, 'w' | 'h' | 'pad'>): { left: number; top: number } {
  const y = (was.top + was.h / 2 - was.pad) / before.scale;
  const page = pageAt(before.tops, y);
  const x = (was.left + was.w / 2 - sideOf(before, was.w)) / before.contentW;
  return {
    left: Math.max(0, x * after.contentW + sideOf(after, now.w) - now.w / 2),
    top: Math.max(0, (after.tops[page] + y - before.tops[page]) * after.scale + now.pad - now.h / 2),
  };
}
