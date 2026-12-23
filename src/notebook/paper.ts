/** Os papéis de um caderno e os riscos de cada um, em pontos do PDF. Vale para o PDF e para a amostra na tela. */
export type Paper = 'branco' | 'pautado' | 'quadriculado' | 'pontilhado';

export const PAPERS: [Paper, string][] = [
  ['pautado', 'Pautado'],
  ['quadriculado', 'Quadriculado'],
  ['pontilhado', 'Pontilhado'],
  ['branco', 'Branco'],
];

/** Nome da informação no PDF que diz que ele é um caderno, e de que papel. */
export const PAPER_KEY = 'AcantoPapel';
export const asPaper = (value: unknown): Paper | null => PAPERS.find(([p]) => p === value)?.[0] ?? null;

/** A4 em pé. */
export const PAGE = { width: 595.28, height: 841.89 };
const MM = 72 / 25.4;
const RULED = 8 * MM;
const SQUARE = 5 * MM;

/** Posições a cada passo, com a sobra dividida igual dos dois lados. */
function steps(length: number, step: number): number[] {
  const n = Math.floor(length / step);
  const start = (length - n * step) / 2;
  return Array.from({ length: n + 1 }, (_, i) => start + i * step);
}

export type Marks = { lines: [number, number, number, number][]; dots: [number, number][] };

/** top: quantas pautas ficam livres no alto, como num caderno de verdade. */
export function paperMarks(paper: Paper, { width, height } = PAGE, top = 3): Marks {
  const xs = steps(width, SQUARE);
  const ys = steps(height, SQUARE);
  if (paper === 'pautado') {
    const lines: Marks['lines'] = [];
    for (let y = height - top * RULED; y > RULED / 2; y -= RULED) lines.push([0, y, width, y]);
    return { lines, dots: [] };
  }
  if (paper === 'quadriculado') {
    return { lines: [...xs.map((x) => [x, 0, x, height] as Marks['lines'][number]), ...ys.map((y) => [0, y, width, y] as Marks['lines'][number])], dots: [] };
  }
  if (paper === 'pontilhado') return { lines: [], dots: xs.flatMap((x) => ys.map((y) => [x, y] as [number, number])) };
  return { lines: [], dots: [] };
}
