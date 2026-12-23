/**
 * Papel noturno: escurece a página só na tela. O PDF não muda.
 *
 * A imagem da página é convertida uma vez, logo depois de desenhada (nada de filtro ligado
 * durante a rolagem ou a escrita): a claridade se inverte e o matiz fica, então um texto
 * vermelho continua vermelho. Fotos e exames ficam como são; as figuras claras só perdem
 * um pouco do brilho. Página escaneada é papel e escurece inteira. Página que já é escura
 * (muito slide é assim) não muda.
 */
import type { Box } from './pageFigures';
import { figuresOf, releaseCanvas, type PDFPageProxy } from './pdfjs';

/** Papel e tinta da noite. O papel também está em viewer.css. */
export const NIGHT_PAPER = '#1e252d';
const NIGHT_INK = '#e2ded4';
/** Figura clara (gráfico, desenho em fundo branco): menos brilho, mesmas cores. */
const DIM = '#cfccc6';

/** Figura que fica como é, em partes da página (0 a 1). light: clara, a tinta por cima dela não inverte. */
export type Kept = Box & { light: boolean };
/** null: a página já é escura, fica como está. */
export type NightLook = { keep: Kept[] } | null;

/** Pixels da página bem reduzida, já sobre papel branco (RGBA). */
export type Sample = { data: Uint8ClampedArray; width: number; height: number };

const DARK_PAGE = 0.42;
/** Página quase toda de cor média (a capa de um caderno, um slide colorido): também fica. */
const COLOR_PAGE = 0.64;
const LIGHT_FIGURE = 0.62;
/** Tanto de papel claro e sem cor assim, a imagem é uma folha escaneada. */
const PAPER_SHARE = 0.55;
/** Folhas escaneadas cobrem a página, às vezes em várias tiras. */
const SCAN_COVER = 0.6;

/** O que fazer com a página. boxes: onde estão as imagens. */
export function chooseLook({ data, width, height }: Sample, boxes: Box[]): NightLook {
  const measure = (b: Box) => {
    let sum = 0;
    let paper = 0;
    let n = 0;
    const x1 = Math.min(width, Math.max(Math.ceil(b.x1 * width), Math.floor(b.x0 * width) + 1));
    const y1 = Math.min(height, Math.max(Math.ceil(b.y1 * height), Math.floor(b.y0 * height) + 1));
    for (let y = Math.max(0, Math.floor(b.y0 * height)); y < y1; y++) {
      for (let x = Math.max(0, Math.floor(b.x0 * width)); x < x1; x++) {
        const i = (y * width + x) * 4;
        const [r, g, c] = [data[i], data[i + 1], data[i + 2]];
        const light = 0.3 * r + 0.59 * g + 0.11 * c;
        sum += light / 255;
        if (light > 200 && Math.max(r, g, c) - Math.min(r, g, c) < 42) paper++;
        n++;
      }
    }
    return n ? { light: sum / n, paper: paper / n } : { light: 1, paper: 0 };
  };
  const whole = measure({ x0: 0, y0: 0, x1: 1, y1: 1 });
  if (whole.light < DARK_PAGE || (whole.light < COLOR_PAGE && whole.paper < 0.3)) return null;
  const figures = boxes.map((b) => ({ b, ...measure(b), area: (b.x1 - b.x0) * (b.y1 - b.y0) }));
  const sheets = figures.filter((f) => f.paper >= PAPER_SHARE);
  const scanned = sheets.reduce((s, f) => s + f.area, 0) >= SCAN_COVER;
  return { keep: figures.filter((f) => !(scanned && sheets.includes(f))).map(({ b, light }) => ({ ...b, light: light > LIGHT_FIGURE })) };
}

const looks = new WeakMap<PDFPageProxy, NightLook>();
export const knownLook = (page: PDFPageProxy) => looks.get(page);

/** Decide pela primeira imagem inteira da página, antes de convertê-la. */
export function lookOf(page: PDFPageProxy, image: HTMLCanvasElement): NightLook {
  const known = looks.get(page);
  if (known !== undefined) return known;
  // Sem saber onde estão as imagens, não arrisca virar um exame em negativo.
  const boxes = figuresOf(page);
  if (!boxes) return null;
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = Math.max(1, Math.round((96 * image.height) / image.width));
  const c2d = c.getContext('2d', { willReadFrequently: true });
  if (!c2d) return { keep: [] };
  c2d.fillStyle = '#fff';
  c2d.fillRect(0, 0, c.width, c.height);
  c2d.drawImage(image, 0, 0, c.width, c.height);
  const look = chooseLook(c2d.getImageData(0, 0, c.width, c.height), boxes);
  releaseCanvas(c);
  looks.set(page, look);
  return look;
}

/**
 * A mesma imagem, em papel noturno. Só contas de mistura do próprio canvas (feitas pela placa
 * de vídeo), sem ler pixel por pixel. region: a parte da página que a imagem mostra (0 a 1).
 */
export function toNight(image: HTMLCanvasElement, look: NonNullable<NightLook>, region = { x: 0, y: 0, w: 1, h: 1 }): HTMLCanvasElement {
  const { width: w, height: h } = image;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const c = out.getContext('2d');
  if (!c) return image;
  const wash = (mode: GlobalCompositeOperation, color: string) => {
    c.globalCompositeOperation = mode;
    c.fillStyle = color;
    c.fillRect(0, 0, w, h);
  };
  c.drawImage(image, 0, 0);
  wash('difference', '#fff');
  // O matiz e a força da cor voltam a ser os da página.
  c.globalCompositeOperation = 'color';
  c.drawImage(image, 0, 0);
  wash('multiply', NIGHT_INK);
  wash('screen', NIGHT_PAPER);
  c.globalCompositeOperation = 'source-over';
  for (const k of look.keep) {
    // Um pixel a mais em volta: a borda da figura é meio transparente e viraria um fio claro.
    const x = Math.floor(((k.x0 - region.x) / region.w) * w) - 1;
    const y = Math.floor(((k.y0 - region.y) / region.h) * h) - 1;
    const kw = Math.ceil(((k.x1 - region.x) / region.w) * w) + 1 - x;
    const kh = Math.ceil(((k.y1 - region.y) / region.h) * h) + 1 - y;
    if (x >= w || y >= h || x + kw <= 0 || y + kh <= 0) continue;
    c.save();
    c.beginPath();
    c.rect(x, y, kw, kh);
    c.clip();
    c.clearRect(x, y, kw, kh);
    c.drawImage(image, 0, 0);
    if (k.light) wash('multiply', DIM);
    c.restore();
  }
  // Onde a página era transparente, continua (os grifos ficam por baixo).
  c.globalCompositeOperation = 'destination-in';
  c.drawImage(image, 0, 0);
  releaseCanvas(image);
  return out;
}

// ------------------------------------------------------------ cores das anotações

type Rgb = [number, number, number];
const parse = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
const hexOf = (c: Rgb) => `#${c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`;
const lum = ([r, g, b]: Rgb) => 0.3 * r + 0.59 * g + 0.11 * b;

/** A mesma cor com outra claridade (a conta do modo "luminosidade" das misturas). */
function withLum(c: Rgb, target: number): Rgb {
  const d = target - lum(c);
  const out = c.map((v) => v + d) as Rgb;
  const l = lum(out);
  const lo = Math.min(...out);
  const hi = Math.max(...out);
  if (lo < 0) return out.map((v) => l + ((v - l) * l) / (l - lo)) as Rgb;
  if (hi > 1) return out.map((v) => l + ((v - l) * (1 - l)) / (hi - l)) as Rgb;
  return out;
}

const cached = (fn: (color: string) => string) => {
  const seen = new Map<string, string>();
  return (color: string) => {
    let out = seen.get(color);
    if (!out) seen.set(color, (out = /^#[0-9a-f]{6}$/i.test(color) ? fn(color) : color));
    return out;
  };
};

/** Cor da caneta no papel noturno: o preto vira claro e o branco, que cobre, vira papel. */
export const nightInk = cached((color) => {
  const c = parse(color);
  const l = lum(c);
  const turned = withLum(c, l > 0.9 ? 1 - l : Math.max(1 - l, 0.52));
  const ink = parse(NIGHT_INK);
  const paper = parse(NIGHT_PAPER);
  return hexOf(turned.map((v, i) => 1 - (1 - v * ink[i]) * (1 - paper[i])) as Rgb);
});

/** Cor do grifo no papel noturno: funda, para a letra clara se ler por cima. */
export const nightMark = cached((color) => hexOf(withLum(parse(color), 0.3)));
