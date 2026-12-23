/**
 * Camadas de uma página (canvas) e as contas de resolução delas.
 *
 * Com muito zoom, a página inteira nítida passaria do limite de memória do Safari.
 * Aí a página fica com uma imagem de base e só uma "janela" (a parte à vista, com
 * folga) é desenhada na resolução cheia da tela.
 */
import type { PageSize } from './pdfjs';

/** Limite de pixels por canvas: o Safari do iPad derruba a página se passar muito da memória. */
export const MAX_PIXELS = 5_000_000;
/**
 * Até aqui a página ainda cabe inteira e nítida num canvas só (A4 na largura do iPad
 * deitado: 7,9 milhões). Sai mais barato, em tempo e em memória, do que base mais janela.
 */
export const WHOLE_PIXELS = 8_200_000;

/** Retângulo dentro da página, em pixels da tela (css). */
export type Area = { x: number; y: number; w: number; h: number };

export const screenDensity = () => window.devicePixelRatio || 1;

/** Posição alinhada aos pixels da tela: camadas e ponta da caneta ficam exatamente no mesmo lugar. */
export const alignToScreen = (v: number) => Math.round(v * screenDensity()) / screenDensity();

/** Pixels por ponto do PDF que cabem no limite, sem passar do pedido. */
export function capScale(size: PageSize, wanted: number, whole = WHOLE_PIXELS) {
  const area = size.width * wanted * size.height * wanted;
  return area > whole ? Math.sqrt(MAX_PIXELS / (size.width * size.height)) : wanted;
}

/** O zoom passou do que a página inteira aguenta com nitidez? */
export const needsWindow = (size: PageSize, scale: number, whole = WHOLE_PIXELS) => {
  const wanted = scale * screenDensity();
  return capScale(size, wanted, whole) < wanted * 0.87;
};

/** Parte da página à vista (sem folga); null se ela está fora da tela. */
export function visibleArea(holder: HTMLElement, cssW: number, cssH: number): Area | null {
  const scroller = holder.closest('.reader-scroll');
  if (!scroller) return null;
  const s = scroller.getBoundingClientRect();
  const p = holder.getBoundingClientRect();
  const x0 = Math.max(0, s.left - p.left);
  const y0 = Math.max(0, s.top - p.top);
  const x1 = Math.min(cssW, s.right - p.left);
  const y1 = Math.min(cssH, s.bottom - p.top);
  return x1 - x0 > 1 && y1 - y0 > 1 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

export const contains = (a: Area, b: Area) => b.x >= a.x - 1 && b.y >= a.y - 1 && b.x + b.w <= a.x + a.w + 1 && b.y + b.h <= a.y + a.h + 1;

/** Janela em torno do que está à vista, com a maior folga que couber no limite. */
export function windowAround(view: Area, cssW: number, cssH: number): Area {
  const d2 = screenDensity() ** 2;
  let pad = 0.25;
  while (pad > 0.01 && view.w * (1 + 2 * pad) * view.h * (1 + 2 * pad) * d2 > MAX_PIXELS) pad -= 0.05;
  pad = Math.max(0, pad);
  const x = Math.max(0, Math.floor(view.x - view.w * pad));
  const y = Math.max(0, Math.floor(view.y - view.h * pad));
  return {
    x,
    y,
    w: Math.min(cssW, Math.ceil(view.x + view.w * (1 + pad))) - x,
    h: Math.min(cssH, Math.ceil(view.y + view.h * (1 + pad))) - y,
  };
}

/** Em porcentagem da página: durante o zoom, a janela estica junto com ela. */
export function placeInPage(el: HTMLElement, area: Area, cssW: number, cssH: number) {
  el.style.left = `${(area.x / cssW) * 100}%`;
  el.style.top = `${(area.y / cssH) * 100}%`;
  el.style.width = `${(area.w / cssW) * 100}%`;
  el.style.height = `${(area.h / cssH) * 100}%`;
}

/** Abre um buraco na camada de base onde a janela nítida está (senão as letras dobram). */
export function punchHole(el: HTMLElement | null | undefined, area: Area | null, cssW: number, cssH: number) {
  if (!el) return;
  if (!area) {
    el.style.clipPath = '';
    return;
  }
  // Meio pixel de sobra evita uma emenda visível.
  const x0 = `${((area.x + 0.5) / cssW) * 100}%`;
  const y0 = `${((area.y + 0.5) / cssH) * 100}%`;
  const x1 = `${((area.x + area.w - 0.5) / cssW) * 100}%`;
  const y1 = `${((area.y + area.h - 0.5) / cssH) * 100}%`;
  el.style.clipPath = `polygon(evenodd, 0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%, ${x0} ${y0}, ${x1} ${y0}, ${x1} ${y1}, ${x0} ${y1}, ${x0} ${y0})`;
}

/**
 * Prepara um canvas para desenhar em coordenadas da página (css). area null = a página
 * toda. Só refaz o canvas se o tamanho mudou.
 */
export function prepareLayer(canvas: HTMLCanvasElement, size: PageSize, scale: number, area: Area | null, clear: boolean) {
  const k = area ? screenDensity() : capScale(size, scale * screenDensity()) / scale;
  const cssW = area ? area.w : size.width * scale;
  const cssH = area ? area.h : size.height * scale;
  const w = Math.max(1, Math.round(cssW * k));
  const h = Math.max(1, Math.round(cssH * k));
  const fresh = canvas.width !== w || canvas.height !== h;
  if (fresh) {
    canvas.width = w;
    canvas.height = h;
  }
  const c2d = canvas.getContext('2d');
  if (!c2d) return null;
  if (clear && !fresh) {
    c2d.setTransform(1, 0, 0, 1, 0, 0);
    c2d.clearRect(0, 0, w, h);
  }
  // O canvas tem pixels inteiros e é esticado até a página: a conta exata evita desvio.
  const kx = w / cssW;
  const ky = h / cssH;
  c2d.setTransform(kx, 0, 0, ky, area ? -area.x * kx : 0, area ? -area.y * ky : 0);
  return c2d;
}

/** Limpa (ou limita o desenho a) uma região, alinhada aos pixels do canvas para não borrar. */
export function snapArea(c2d: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): Area {
  const m = c2d.getTransform();
  const left = Math.floor(x0 * m.a + m.e) - 1;
  const top = Math.floor(y0 * m.d + m.f) - 1;
  const right = Math.ceil(x1 * m.a + m.e) + 1;
  const bottom = Math.ceil(y1 * m.d + m.f) + 1;
  return { x: (left - m.e) / m.a, y: (top - m.f) / m.d, w: (right - left) / m.a, h: (bottom - top) / m.d };
}

// ------------------------------------------------------------ miniaturas guardadas

/** Páginas já vistas, bem pequenas: ao voltar a elas, aparecem na hora em vez do branco. */
const MINI_W = 320;
const MINI_KEEP = 24;
const minis = new WeakMap<object, Map<string, HTMLCanvasElement>>();

export function keepMini(doc: object, key: string, from: HTMLCanvasElement) {
  if (from.width < MINI_W) return;
  let map = minis.get(doc);
  if (!map) minis.set(doc, (map = new Map()));
  const c = map.get(key) ?? document.createElement('canvas');
  map.delete(key);
  c.width = MINI_W;
  c.height = Math.round((from.height / from.width) * MINI_W);
  c.getContext('2d')?.drawImage(from, 0, 0, c.width, c.height);
  map.set(key, c);
  const oldest = map.keys().next().value;
  if (map.size > MINI_KEEP && oldest !== undefined) {
    const old = map.get(oldest)!;
    old.width = old.height = 0;
    map.delete(oldest);
  }
}

export function copyMini(doc: object, key: string): HTMLCanvasElement | null {
  const mini = minis.get(doc)?.get(key);
  if (!mini?.width) return null;
  const c = document.createElement('canvas');
  c.width = mini.width;
  c.height = mini.height;
  c.getContext('2d')?.drawImage(mini, 0, 0);
  return c;
}
