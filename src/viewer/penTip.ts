/**
 * Ponta provisória da caneta: um canvas pequeno que anda junto com ela e mostra o pedaço
 * que ainda não virou tinta (o fim da curva, o ponto real e a previsão do sistema para
 * o próximo quadro). É refeito a cada movimento, então nunca deixa rastro no traço.
 */
import type { Pt } from '../annotations/model';
import { screenDensity } from './pageLayers';

/** Lado do canvas, em pixels da tela. */
const SIDE = 224;

export type Tip = { from: Pt; via: Pt[]; width: number; color: string };

export function drawTip(canvas: HTMLCanvasElement, tip: Tip, cssW: number, cssH: number) {
  const k = screenDensity();
  if (canvas.width !== SIDE * k) canvas.width = canvas.height = SIDE * k;
  const c2d = canvas.getContext('2d');
  if (!c2d) return;
  const x = Math.round((tip.from.x - SIDE / 2) * k) / k;
  const y = Math.round((tip.from.y - SIDE / 2) * k) / k;
  c2d.setTransform(1, 0, 0, 1, 0, 0);
  c2d.clearRect(0, 0, canvas.width, canvas.height);
  c2d.setTransform(k, 0, 0, k, -x * k, -y * k);
  c2d.save();
  c2d.beginPath();
  c2d.rect(0, 0, cssW, cssH);
  c2d.clip();
  c2d.strokeStyle = tip.color;
  c2d.lineWidth = tip.width;
  c2d.lineCap = 'round';
  c2d.lineJoin = 'round';
  c2d.beginPath();
  c2d.moveTo(tip.from.x, tip.from.y);
  const v = tip.via;
  for (let i = 0; i < v.length - 1; i++) c2d.quadraticCurveTo(v[i].x, v[i].y, (v[i].x + v[i + 1].x) / 2, (v[i].y + v[i + 1].y) / 2);
  c2d.lineTo(v[v.length - 1].x, v[v.length - 1].y);
  c2d.stroke();
  c2d.restore();
  canvas.style.transform = `translate(${x}px, ${y}px)`;
  canvas.style.visibility = 'visible';
}

export function hideTip(canvas: HTMLCanvasElement | null) {
  if (canvas) canvas.style.visibility = 'hidden';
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
