/**
 * Onde estão as imagens de uma página, lendo os comandos de desenho que o pdf.js já tem.
 *
 * O pdf.js também sabe dizer (recordImages), mas erra a posição das que estão dentro de um
 * grupo transparente, comuns em PDF de slides: o papel noturno viraria o exame em negativo.
 */
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

export type Box = { x0: number; y0: number; x1: number; y1: number };
type Matrix = readonly number[];
type Commands = { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> };

const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

/** Caixa reta em volta do retângulo já transformado. */
function boxOf(m: Matrix, [x0, y0, x1, y1]: ArrayLike<number> & Iterable<number>): Box {
  const xs = [x0, x1].flatMap((x) => [y0, y1].map((y) => m[0] * x + m[2] * y + m[4]));
  const ys = [x0, x1].flatMap((x) => [y0, y1].map((y) => m[1] * x + m[3] * y + m[5]));
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

const cross = (a: Box, b: Box): Box => ({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });

/** Caixas das imagens, em partes da página (0 a 1). view: a página em escala 1. */
export function figureBoxes(list: Commands, view: { transform: Matrix; width: number; height: number }): Box[] {
  type State = { m: Matrix; clip: Box };
  let now: State = { m: view.transform, clip: { x0: 0, y0: 0, x1: view.width, y1: view.height } };
  const stack: State[] = [];
  const push = () => void stack.push(now);
  const pop = () => void (now = stack.pop() ?? now);
  const clipTo = (b: Box) => (now = { ...now, clip: cross(now.clip, b) });
  /** Dentro da máscara de um grupo as imagens não aparecem: só recortam. */
  let masks = 0;
  const groups: boolean[] = [];
  let clipping = false;
  const out: Box[] = [];
  const image = (m: Matrix) => {
    if (masks) return;
    const b = cross(boxOf(m, [0, 0, 1, 1]), now.clip);
    if (b.x1 - b.x0 > 0.5 && b.y1 - b.y0 > 0.5) out.push({ x0: b.x0 / view.width, y0: b.y0 / view.height, x1: b.x1 / view.width, y1: b.y1 / view.height });
  };
  for (let i = 0; i < list.fnArray.length; i++) {
    const args = (list.argsArray[i] ?? []) as unknown[];
    switch (list.fnArray[i]) {
      case OPS.save:
        push();
        break;
      case OPS.restore:
        pop();
        break;
      case OPS.transform:
        now = { ...now, m: times(now.m, args as unknown as number[]) };
        break;
      case OPS.paintFormXObjectBegin: {
        push();
        const [matrix, bbox] = args as [number[] | null, number[] | null];
        if (matrix) now = { ...now, m: times(now.m, matrix) };
        if (bbox) clipTo(boxOf(now.m, bbox));
        break;
      }
      case OPS.beginGroup: {
        push();
        const g = args[0] as { matrix?: number[] | null; bbox?: number[] | null; smask?: unknown };
        if (g.bbox) clipTo(boxOf(g.matrix ? times(now.m, g.matrix) : now.m, g.bbox));
        groups.push(!!g.smask);
        if (g.smask) masks++;
        break;
      }
      case OPS.endGroup:
        if (groups.pop()) masks--;
        pop();
        break;
      case OPS.paintFormXObjectEnd:
        pop();
        break;
      case OPS.clip:
      case OPS.eoClip:
        clipping = true;
        break;
      case OPS.constructPath: {
        const area = args[2] as number[] | null;
        if (clipping && area) clipTo(boxOf(now.m, area));
        clipping = false;
        break;
      }
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
        image(now.m);
        break;
      case OPS.paintInlineImageXObjectGroup:
        for (const e of args[1] as { transform: number[] }[]) image(times(now.m, e.transform));
        break;
      case OPS.paintImageXObjectRepeat: {
        const [, sx, sy, at] = args as [unknown, number, number, ArrayLike<number>];
        for (let k = 0; k + 1 < at.length; k += 2) image(times(now.m, [sx, 0, 0, sy, at[k], at[k + 1]]));
        break;
      }
    }
  }
  return out;
}
