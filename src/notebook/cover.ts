/**
 * Capa dos cadernos, como um livro antigo: pano tingido, lombada com nervos, o ramo gravado
 * e o título numa etiqueta de papel. As mesmas medidas servem ao PDF e à tela, em quintos
 * de ponto (a folha A4 tem 119 por 168,4).
 */
export const COVER = { width: 119, height: 168.4 };
export const SPINE = 9;
/** Nervos da lombada: altura de cada par. */
export const BANDS = [22, 60, 98, 136];
export const LABEL = { x: 28, y: 22, w: 73, h: 44, rule: 2.2, pad: 5 };
/** Onde o ramo entra: pela direita, embaixo. */
export const COVER_SPRIG = { x: -34.5, y: 72, scale: 1.294 };
/** Papel da etiqueta e cor clara do ramo; tinta do título. */
export const LABEL_PAPER = '#f6efdc';
export const LABEL_INK = '#2c2a24';

export const TITLE_FONT = '"Goudy Bookletter 1911", Georgia, serif';
const SIZES = [12, 10.5, 9, 7.8, 6.8, 6];
export const LINE = 1.16;

export type TitleLayout = { size: number; lines: string[] };

/** A maior letra em que o título cabe na etiqueta sem partir palavra. Não coube: a menor, com reticências. */
export function layoutTitle(title: string, widthOf: (text: string, size: number) => number): TitleLayout {
  const maxW = LABEL.w - 2 * LABEL.pad;
  const maxH = LABEL.h - 2 * LABEL.pad;
  const words = title.replace(/_/g, ' ').trim().split(/\s+/).filter(Boolean);
  const wrap = (size: number) => {
    const lines: string[] = [];
    for (const word of words) {
      const tail = lines[lines.length - 1];
      if (tail !== undefined && widthOf(`${tail} ${word}`, size) <= maxW) lines[lines.length - 1] = `${tail} ${word}`;
      else lines.push(word);
    }
    return lines;
  };
  for (const size of SIZES) {
    const lines = wrap(size);
    if (lines.length * size * LINE <= maxH && lines.every((l) => widthOf(l, size) <= maxW)) return { size, lines };
  }
  const size = SIZES[SIZES.length - 1];
  const most = Math.floor(maxH / (size * LINE));
  const all = wrap(size);
  const cut = (line: string, more: boolean) => {
    if (!more && widthOf(line, size) <= maxW) return line;
    let s = line;
    while (s && widthOf(`${s}…`, size) > maxW) s = s.slice(0, -1);
    return `${s.trimEnd()}…`;
  };
  return { size, lines: all.slice(0, most).map((l, i) => cut(l, i === most - 1 && all.length > most)) };
}

/** Altura da linha de base de cada linha, com o título no meio da etiqueta. */
export const baseline = ({ size, lines }: TitleLayout, i: number) => LABEL.y + LABEL.h / 2 + (i - (lines.length - 1) / 2) * size * LINE + size * 0.31;
