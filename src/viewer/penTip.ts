/**
 * Ponta provisória da caneta: um canvas pequeno que anda junto com ela e mostra o pedaço
 * que ainda não virou tinta (o fim da curva, a ponta afinada e a previsão do sistema para
 * o próximo quadro). É refeito a cada movimento, então nunca deixa rastro no traço.
 */
import type { Bounds } from '../annotations/model';

/** Lado do canvas, em pixels dele: dobra só se o pedaço não couber (muito zoom). */
const SIDE = 448;
const MAX_SIDE = 3584;

/**
 * Desenha a ponta na mesma grade de pixels da camada viva (grid): ao soltar, o traço
 * definitivo cai exatamente nos mesmos pixels.
 */
export function drawTip(canvas: HTMLCanvasElement, grid: DOMMatrix, area: Bounds, cssW: number, cssH: number, draw: (c2d: CanvasRenderingContext2D) => void) {
  const x = Math.floor(area[0] * grid.a + grid.e);
  const y = Math.floor(area[1] * grid.d + grid.f);
  const need = Math.max(area[2] * grid.a + grid.e - x, area[3] * grid.d + grid.f - y) + 2;
  let side = Math.max(SIDE, canvas.width);
  while (side < need && side < MAX_SIDE) side *= 2;
  if (canvas.width !== side) canvas.width = canvas.height = side;
  const c2d = canvas.getContext('2d');
  if (!c2d) return;
  c2d.setTransform(1, 0, 0, 1, 0, 0);
  c2d.clearRect(0, 0, side, side);
  c2d.setTransform(grid.a, 0, 0, grid.d, grid.e - x, grid.f - y);
  c2d.save();
  c2d.beginPath();
  c2d.rect(0, 0, cssW, cssH);
  c2d.clip();
  draw(c2d);
  c2d.restore();
  canvas.style.width = `${side / grid.a}px`;
  canvas.style.height = `${side / grid.d}px`;
  canvas.style.transform = `translate(${(x - grid.e) / grid.a}px, ${(y - grid.f) / grid.d}px)`;
  canvas.style.visibility = 'visible';
}

export function hideTip(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  canvas.style.visibility = 'hidden';
  // Mesmo escondida ela conta na área de rolagem: volta para dentro da página.
  canvas.style.transform = '';
}

/** O zoom mudou: o tamanho da ponta, em pixels do zoom anterior, não vale mais. */
export function resetTip(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  canvas.removeAttribute('style');
  if (canvas.width > SIDE) canvas.width = canvas.height = 0;
}

/**
 * Pontos previstos pelo sistema (Safari 18.2+), só o bastante para cobrir um quadro.
 * Previsão longa demais passa do ponto nas curvas: limita ao tamanho do último passo.
 */
export function predicted(e: PointerEvent, step: number): PointerEvent[] {
  if (typeof e.getPredictedEvents !== 'function') return [];
  const out: PointerEvent[] = [];
  for (const p of e.getPredictedEvents()) {
    if (p.timeStamp - e.timeStamp > 17) break;
    if (Math.hypot(p.clientX - e.clientX, p.clientY - e.clientY) > Math.max(6, step * 1.25)) break;
    out.push(p);
  }
  return out;
}
