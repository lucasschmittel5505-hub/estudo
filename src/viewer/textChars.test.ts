import { describe, expect, it } from 'vitest';

import type { Bounds } from '../annotations/model';
import { buildPageText, HighlightTracker, type FontWidths } from './textChars';

const SIZE = 10;
/** Fonte de teste em que toda letra tem meio corpo (5 pontos) e o espaço também. */
const mono: FontWidths = new Map([['f', new Map(Array.from('abcdefghijklmnopqrstuvwxyzáãçéíóõú .,-—0123456789').map((c) => [c, 500]))]]);
const item = (str: string, x: number, y: number, extra: Partial<{ width: number; transform: number[]; height: number }> = {}) => ({
  str,
  transform: [SIZE, 0, 0, SIZE, x, y],
  width: str.length * 5,
  height: SIZE,
  fontName: 'f',
  ...extra,
});
const build = (items: unknown[]) => buildPageText(items, {}, mono);

/** Arrasta a caneta pelos pontos (com passos de 2 pt) e devolve o grifo final. */
function drag(items: unknown[], path: [number, number][]): Bounds[] {
  const [first, ...rest] = path.map(([x, y]) => ({ x, y }));
  const t = new HighlightTracker(build(items), first, 7);
  let from = first;
  let out: Bounds[] = [];
  for (const to of rest) {
    const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 2));
    for (let i = 1; i <= n; i++) out = t.move({ x: from.x + ((to.x - from.x) * i) / n, y: from.y + ((to.y - from.y) * i) / n }) ?? [];
    from = to;
  }
  return out;
}
const xs = (r: Bounds[]) => r.map((b) => [Math.round(b[0]), Math.round(b[2])]);

// "o coração bate forte": o=100..105, coração=110..145, bate=150..170, forte=175..200
const line1 = item('o coração bate forte', 100, 700);
const line2 = item('e bombeia o sangue todo', 100, 688);
const line3 = item('para o corpo inteiro', 100, 676);
const MID = 703; // meio da primeira linha

describe('linhas e palavras', () => {
  it('junta os pedaços de uma linha e separa as palavras', () => {
    const t = build([item('o cora', 100, 700), item('ção bate', 130, 700)]);
    expect(t.lines).toHaveLength(1);
    expect(t.lines[0].words.map((w) => [w.u0, w.u1])).toEqual([[100, 105], [110, 145], [150, 170]]);
  });

  it('texto justificado: a sobra vai para os espaços, as letras não esticam', () => {
    const t = build([item('uma linha', 100, 700, { width: 53 })]);
    expect(t.lines[0].words.map((w) => [w.u0, w.u1])).toEqual([[100, 115], [128, 153]]);
  });

  it('expoente não muda a altura da linha', () => {
    const plain = build([item('energia de m', 100, 700)]).lines[0];
    const t = build([item('energia de m', 100, 700), item('2', 160, 704, { transform: [6, 0, 0, 6, 160, 704], height: 6, width: 3 })]);
    expect(t.lines).toHaveLength(1);
    expect([t.lines[0].v0, t.lines[0].v1]).toEqual([plain.v0, plain.v1]);
  });

  it('linhas apertadas não se sobrepõem', () => {
    const t = build([item('primeira linha', 100, 700), item('segunda linha', 100, 691)]);
    expect(t.lines[1].v1).toBeLessThanOrEqual(t.lines[0].v0);
  });

  it('corredor estreito entre colunas (artigo): não emenda, na ordem que for', () => {
    const rows = [700, 688, 676, 664];
    const left = rows.map((y) => item('coluna da esquerda', 50, y)); // até 140
    const right = rows.map((y) => item('coluna da direita', 153, y));
    expect(build([...left, ...right]).lines).toHaveLength(8);
    expect(build(rows.flatMap((_, i) => [left[i], right[i]])).lines).toHaveLength(8);
  });

  it('vão largo de texto justificado continua na mesma linha', () => {
    const t = build([item('acceptor', 50, 700), item(' ', 90, 700, { width: 13 }), item('to', 103, 700), item(' ', 113, 700, { width: 13 }), item('five', 126, 700)]);
    expect(t.lines).toHaveLength(1);
    expect(t.lines[0].words).toHaveLength(3);
  });

  it('duas colunas lado a lado são linhas diferentes', () => {
    expect(build([item('coluna da esquerda', 50, 700), item('coluna da direita', 160, 700)]).lines).toHaveLength(2);
  });
});

describe('grifo de uma linha', () => {
  it('pega as palavras percorridas, inteiras', () => {
    expect(xs(drag([line1], [[112, MID], [168, MID]]))).toEqual([[110, 170]]);
  });

  it('encostar numa letra da palavra vizinha não a pega', () => {
    expect(xs(drag([line1], [[142, MID], [180, MID]]))).toEqual([[150, 170]]);
  });

  it('da direita para a esquerda dá o mesmo resultado', () => {
    expect(xs(drag([line1], [[168, MID], [112, MID]]))).toEqual([[110, 170]]);
  });

  it('um arrasto curto dentro de uma palavra pega a palavra', () => {
    expect(xs(drag([line1], [[120, MID], [127, MID]]))).toEqual([[110, 145]]);
  });

  it('começa antes da primeira letra, na margem', () => {
    expect(xs(drag([line1, line2], [[88, MID], [146, MID]]))).toEqual([[100, 145]]);
  });

  it('começa bem longe do texto e entra nele', () => {
    expect(xs(drag([line1, line2], [[20, MID], [146, MID]]))).toEqual([[100, 145]]);
  });

  it('ao lado do texto, afastando-se dele, não é grifo de texto', () => {
    const at = (from: number, to: number) => new HighlightTracker(build([line1]), { x: from, y: MID }, 7).move({ x: to, y: MID });
    expect(at(210, 240)).toBeNull(); // nota à mão depois do fim da linha
    expect(at(90, 75)).toBeNull(); // na margem, para fora
    expect(at(75, 90)).toEqual([]); // ainda pode chegar ao texto
    expect(at(190, 240)).not.toBeNull(); // começou dentro da última palavra
  });

  it('passa do fim da linha sem pular para outra', () => {
    expect(xs(drag([line2, item('fim', 100, 676)], [[100, 679], [190, 680]]))).toEqual([[100, 115]]);
  });

  it('toque na entrelinha: vale a linha por onde o arrasto segue', () => {
    const r = drag([line1, line2], [[101, 697], [110, 702], [168, 703]]);
    expect(xs(r)).toEqual([[100, 170]]);
    expect(r[0][1]).toBeGreaterThan(696);
  });

  it('escorregar três quartos da entrelinha não troca de linha', () => {
    expect(xs(drag([line1, line2], [[101, 703], [150, 698], [198, 694]]))).toEqual([[100, 200]]);
  });

  it('palavra com hífen e pontuação vai inteira', () => {
    // pré-natal, = 100..150
    expect(xs(drag([item('pre-natal, ok', 100, 700)], [[101, MID], [148, MID]]))).toEqual([[100, 150]]);
  });
});

describe('grifo de várias linhas', () => {
  it('seleção contínua: do começo até onde a caneta está', () => {
    const r = drag([line1, line2, line3], [[151, MID], [190, 690], [129, 679]]);
    expect(xs(r)).toEqual([[150, 200], [100, 215], [100, 130]]);
  });

  it('de baixo para cima dá o mesmo trecho', () => {
    const r = drag([line1, line2, line3], [[129, 679], [190, 690], [151, MID]]);
    expect(xs(r)).toEqual([[150, 200], [100, 215], [100, 130]]);
  });

  it('os retângulos de linhas vizinhas não se cruzam', () => {
    const r = drag([line1, line2, line3], [[151, MID], [125, 679]]);
    for (let i = 1; i < r.length; i++) expect(r[i][3]).toBeLessThanOrEqual(r[i - 1][1] + 1e-6);
  });

  it('em duas colunas, fica na coluna da caneta (mesmo com o PDF escrito em linhas)', () => {
    const items = [700, 688, 676].flatMap((y) => [item('coluna da esquerda', 50, y), item('coluna da direita', 170, y)]);
    const r = drag(items, [[51, 703], [139, 679]]);
    expect(xs(r)).toEqual([[50, 140], [50, 140], [50, 140]]);
  });

  it('de uma coluna para a outra segue a ordem de leitura', () => {
    const left = [700, 688, 676].map((y) => item('coluna da esquerda', 50, y));
    const right = [700, 688, 676].map((y) => item('coluna da direita', 170, y));
    const r = drag([...left, ...right], [[51, 679], [250, 703]]);
    expect(xs(r)).toEqual([[50, 140], [170, 255]]);
  });

  it('na tabela, atravessar a linha pega cada célula sem pintar o vão', () => {
    const items = [item('sódio', 50, 700), item('140', 150, 700), item('normal', 250, 700), item('potássio', 50, 684), item('4', 150, 684)];
    expect(xs(drag(items, [[50, 703], [282, 703]]))).toEqual([[50, 75], [150, 165], [250, 280]]);
  });
});

describe('texto girado', () => {
  it('página deitada: grifa ao longo do texto', () => {
    const up = item('uma linha', 300, 100, { transform: [0, SIZE, -SIZE, 0, 300, 100] });
    // u = y; "uma" vai de y=100 a 115, "linha" de 120 a 145
    const [r] = drag([up], [[297, 119], [297, 146]]);
    expect(Math.round(r[1])).toBe(120);
    expect(Math.round(r[3])).toBe(145);
    expect(r[0]).toBeLessThan(300 - 7);
    expect(r[2]).toBeGreaterThan(300);
  });

  it('marca d’água na diagonal é ignorada', () => {
    expect(build([item('rascunho', 100, 100, { transform: [7, 7, -7, 7, 100, 100] })]).lines).toHaveLength(0);
  });
});

describe('prévia que segue a caneta', () => {
  const at = (path: [number, number][]) => {
    const [first, ...rest] = path.map(([x, y]) => ({ x, y }));
    const t = new HighlightTracker(build([line1, line2, line3]), first, 7);
    for (const p of rest) t.move(p);
    return t.strips(rest[rest.length - 1], 1).map((s) => [Math.round(s.a), Math.round(s.b), s.live]);
  };

  it('a borda fica na caneta, no meio da palavra, e o começo encaixa', () => {
    expect(at([[112, MID], [160, MID], [184, MID]])).toEqual([[110, 184, 'b']]);
  });

  it('para trás, a borda viva é a do começo', () => {
    expect(at([[195, MID], [160, MID], [133, MID]])).toEqual([[133, 200, 'a']]);
  });

  it('na linha de baixo, a de cima vai até o fim', () => {
    const strips = at([[112, MID], [150, MID], [150, 691], [137, 691]]);
    expect(strips).toEqual([[110, 200, null], [100, 137, 'b']]);
  });

  it('não passa do fim da linha', () => {
    expect(at([[112, MID], [180, MID], [260, MID]])).toEqual([[110, 200, 'b']]);
  });
});
