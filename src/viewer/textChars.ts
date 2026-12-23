/**
 * Texto da página em linhas e palavras, para o grifo seguir as letras.
 *
 * O pdf.js entrega pedaços de texto soltos, na ordem do arquivo. Aqui eles viram linhas
 * pela posição na página (colunas e células de tabela ficam separadas), e cada linha
 * guarda só onde cada palavra começa e termina.
 *
 * Tudo é medido no sentido da leitura: u corre ao longo da linha e v para cima dela.
 * Assim o texto girado (páginas deitadas) segue as mesmas contas.
 */
import type { Bounds, Pt } from '../annotations/model';
import type { Strip } from './highlightFlow';

type Item = { str: string; transform: number[]; width: number; height: number; fontName?: string };
type Style = { fontFamily?: string; ascent?: number; descent?: number; vertical?: boolean };

/** Larguras reais das letras (milésimos do corpo) por fonte, lidas do próprio PDF. */
export type FontWidths = Map<string, Map<string, number>>;

/** Quartos de volta do texto, no sentido anti-horário. */
type Dir = 0 | 1 | 2 | 3;
type UV = { u: number; v: number };
export type Word = { u0: number; u1: number };
export type TextLine = { dir: Dir; u0: number; u1: number; v0: number; v1: number; size: number; words: Word[] };
export type PageText = { lines: TextLine[] };

function toUV(p: Pt, dir: Dir): UV {
  switch (dir) {
    case 0:
      return { u: p.x, v: p.y };
    case 1:
      return { u: p.y, v: -p.x };
    case 2:
      return { u: -p.x, v: -p.y };
    case 3:
      return { u: -p.y, v: p.x };
  }
}

function toBounds(u0: number, u1: number, v0: number, v1: number, dir: Dir): Bounds {
  switch (dir) {
    case 0:
      return [u0, v0, u1, v1];
    case 1:
      return [-v1, u0, -v0, u1];
    case 2:
      return [-u1, -v1, -u0, -v0];
    case 3:
      return [v0, -u1, v1, -u0];
  }
}

// ------------------------------------------------------------ medir letras

let measureCtx: CanvasRenderingContext2D | null = null;
function measurer() {
  if (!measureCtx && typeof document !== 'undefined') measureCtx = document.createElement('canvas').getContext('2d');
  return measureCtx;
}

/** Largura de cada letra do pedaço, somando exatamente a largura dele. */
function advances(chars: string[], it: Item, size: number, family: string, table: Map<string, number> | undefined): number[] {
  const known: (number | undefined)[] = chars.map(() => undefined);
  if (table) {
    for (let i = 0; i < chars.length; i++) {
      // Ligaduras ("fi", "ffl") são uma letra só na fonte e várias no texto.
      for (let n = Math.min(3, chars.length - i); n >= 1; n--) {
        const w = table.get(chars.slice(i, i + n).join(''));
        if (w === undefined) continue;
        for (let k = 0; k < n; k++) known[i + k] = (w * size) / 1000 / n;
        i += n - 1;
        break;
      }
    }
  }
  const m = measurer();
  if (m) m.font = `100px ${family}`;
  const raw = chars.map((c, i) => known[i] ?? ((m ? m.measureText(c).width : c === ' ' ? 28 : 50) * size) / 100);
  const sum = raw.reduce((a, b) => a + b, 0) || 1;
  const extra = it.width - sum;
  const spaces = chars.filter((c) => /\s/.test(c)).length;
  // Texto justificado: a sobra está nos espaços, não nas letras.
  if (spaces && extra > 0 && extra / spaces < size * 1.5 && known.some((k) => k !== undefined)) {
    return raw.map((w, i) => (/\s/.test(chars[i]) ? w + extra / spaces : w));
  }
  return raw.map((w) => (w * it.width) / sum);
}

// ------------------------------------------------------------ montar as linhas

/** Letra (ou espaço) dentro de uma linha; cut: começa palavra nova depois dela. */
type Cell = { u0: number; u1: number; space: boolean; cut: boolean };
type Draft = { dir: Dir; base: number; size: number; asc: number; desc: number; weight: number; u0: number; u1: number; cells: Cell[] };

/**
 * Maior vão (em corpos) entre pedaços da mesma linha. O vão entre duas colunas pode ser
 * menor que um espaço de texto justificado, então o tamanho sozinho não decide: o vão
 * largo só vale entre pedaços escritos em seguida e fora de um começo de coluna.
 */
const WIDE_GAP = 1.6;
const TIGHT_GAP = 0.6;
/** Vãos que terminam no mesmo lugar em tantas linhas são o corredor entre duas colunas. */
const COLUMN_ROWS = 4;

const sameBase = (a: Draft, b: Draft) => Math.abs(a.base - b.base) < Math.max(a.size, b.size) * (Math.min(a.size, b.size) < Math.max(a.size, b.size) * 0.8 ? 0.55 : 0.3);
const gapOf = (a: { u0: number; u1: number }, b: { u0: number; u1: number }) => Math.max(a.u0, b.u0) - Math.min(a.u1, b.u1);

function absorb(line: Draft, d: Draft) {
  // A linha segue o tamanho que tem mais letras (um expoente não muda a altura do grifo).
  if (d.weight > line.weight) {
    line.base = d.base;
    line.size = d.size;
    line.asc = d.asc;
    line.desc = d.desc;
    line.weight = d.weight;
  } else if (Math.abs(d.size - line.size) < 0.1 && Math.abs(d.base - line.base) < 0.1) line.weight += d.weight;
  line.u0 = Math.min(line.u0, d.u0);
  line.u1 = Math.max(line.u1, d.u1);
  line.cells.push(...d.cells);
}

function wordsOf(d: Draft): Word[] {
  const cells = [...d.cells].sort((a, b) => a.u0 - b.u0);
  const words: Word[] = [];
  let cur: Word | null = null;
  for (const c of cells) {
    if (c.space) {
      cur = null;
      continue;
    }
    if (cur && c.u0 - cur.u1 < d.size * 0.18) cur.u1 = Math.max(cur.u1, c.u1);
    else words.push((cur = { u0: c.u0, u1: c.u1 }));
    if (c.cut) cur = null;
  }
  return words;
}

/** Onde começam colunas à direita de outras: o mesmo começo, depois de um vão, em várias linhas. */
function columnStarts(runs: Draft[]): { dir: Dir; u: number }[] {
  const found: { dir: Dir; u: number; rows: number }[] = [];
  let prev: Draft | null = null;
  for (const run of runs) {
    if (!run.weight) continue;
    if (prev && prev.dir === run.dir && sameBase(prev, run) && run.u0 - prev.u1 > run.size * 0.8) {
      const hit = found.find((c) => c.dir === run.dir && Math.abs(c.u - run.u0) < 1.5);
      if (hit) hit.rows++;
      else found.push({ dir: run.dir, u: run.u0, rows: 1 });
    }
    prev = run;
  }
  return found.filter((c) => c.rows >= COLUMN_ROWS);
}

export function buildPageText(items: unknown[], styles: Record<string, Style> = {}, widths?: FontWidths): PageText {
  const runs: Draft[] = [];
  for (const raw of items) {
    const it = raw as Item;
    if (!it || typeof it.str !== 'string' || !it.str || !Array.isArray(it.transform) || !it.width) continue;
    const [a, b, c, d, e, f] = it.transform;
    const main = Math.max(Math.abs(a), Math.abs(b));
    // Só texto reto ou girado em quartos de volta (marca d'água na diagonal fica de fora).
    if (!main || Math.min(Math.abs(a), Math.abs(b)) > main * 0.05) continue;
    const dir: Dir = Math.abs(a) >= Math.abs(b) ? (a > 0 ? 0 : 2) : b > 0 ? 1 : 3;
    const style = (it.fontName && styles[it.fontName]) || {};
    if (style.vertical) continue;
    const size = it.height || Math.hypot(c, d) || main;
    const start = toUV({ x: e, y: f }, dir);
    const chars = Array.from(it.str);
    const adv = advances(chars, it, main, style.fontFamily || 'sans-serif', it.fontName ? widths?.get(it.fontName) : undefined);
    let u = start.u;
    const cells: Cell[] = chars.map((ch, i) => {
      const cell = { u0: u, u1: u + adv[i], space: /\s/.test(ch), cut: ch === '—' || ch === '…' };
      u += adv[i];
      return cell;
    });
    const run: Draft = {
      dir,
      base: start.v,
      size,
      asc: style.ascent && style.ascent > 0.5 ? Math.min(style.ascent, 0.92) : 0.8,
      desc: style.descent && style.descent < 0 ? Math.max(style.descent, -0.28) : -0.22,
      weight: it.str.trim().length,
      u0: start.u,
      u1: u,
      cells,
    };
    runs.push(run);
  }
  const columns = columnStarts(runs);
  const drafts: Draft[] = [];
  let prev: { run: Draft; line: Draft } | null = null;
  for (const run of runs) {
    if (!run.weight) {
      // Espaço solto: separa palavras, mas não emenda uma coluna na outra.
      if (prev && prev.run.dir === run.dir && sameBase(prev.line, run)) prev.line.cells.push(...run.cells);
      continue;
    }
    const follows = prev && prev.run.dir === run.dir && sameBase(prev.run, run) && run.u0 >= prev.run.u1 - run.size * 0.3;
    let best: Draft | null = null;
    let bestGap = Infinity;
    for (const l of drafts) {
      if (l.dir !== run.dir || !sameBase(l, run)) continue;
      const g = gapOf(l, run);
      const wide = follows && l === prev!.line && !columns.some((c) => c.dir === run.dir && Math.abs(c.u - run.u0) < 1.5);
      if (g < Math.max(l.size, run.size) * (wide ? WIDE_GAP : TIGHT_GAP) && g < bestGap) {
        best = l;
        bestGap = g;
      }
    }
    if (best) absorb(best, run);
    else drafts.push((best = { ...run, cells: [...run.cells] }));
    prev = { run, line: best };
  }
  // Um pedaço pode ter ligado duas partes da mesma linha que estavam separadas.
  for (let i = 0; i < drafts.length; i++) {
    for (let j = drafts.length - 1; j > i; j--) {
      const p = drafts[i];
      const q = drafts[j];
      if (p.dir === q.dir && sameBase(p, q) && gapOf(p, q) < Math.max(p.size, q.size) * TIGHT_GAP) {
        absorb(p, q);
        drafts.splice(j, 1);
      }
    }
  }
  const lines: TextLine[] = [];
  for (const d of drafts) {
    const words = wordsOf(d);
    if (!words.length) continue;
    lines.push({
      dir: d.dir,
      u0: words[0].u0,
      u1: words[words.length - 1].u1,
      v0: d.base + d.desc * d.size,
      v1: d.base + d.asc * d.size,
      size: d.size,
      words,
    });
  }
  separate(lines);
  return { lines };
}

/** Linhas vizinhas apertadas: divide o espaço entre elas, para um grifo não invadir o outro. */
function separate(lines: TextLine[]) {
  for (const low of lines) {
    let above: TextLine | null = null;
    for (const l of lines) {
      if (l === low || l.dir !== low.dir || gapOf(l, low) >= 0 || sameRow(l, low)) continue;
      if (center(l) > center(low) && (!above || center(l) < center(above))) above = l;
    }
    if (above && above.v0 < low.v1) above.v0 = low.v1 = (above.v0 + low.v1) / 2;
  }
}

const lineRect = (l: TextLine, u0: number, u1: number) => toBounds(u0, u1, l.v0, l.v1, l.dir);
const center = (l: TextLine) => (l.v0 + l.v1) / 2;
const height = (l: TextLine) => l.v1 - l.v0;
const sameRow = (a: TextLine, b: TextLine) => a.dir === b.dir && Math.abs(center(a) - center(b)) < Math.min(height(a), height(b)) * 0.5;

// ------------------------------------------------------------ escolher as palavras

type Spot = { line: TextLine; u: number };

/**
 * Quanto da palavra a caneta precisa cobrir. Na ponta que anda, metade: a prévia mostra
 * na hora se pegou. No começo do arrasto, um pouco menos: já não dá para corrigir.
 */
const NEED_START = 0.35;
const NEED_END = 0.5;

function covered(line: TextLine, lo: number, hi: number, needLo: number, needHi: number): Word | null {
  let out: Word | null = null;
  for (const w of line.words) {
    const inside = Math.min(hi, w.u1) - Math.max(lo, w.u0);
    if (inside <= 0) continue;
    const need = w.u0 < lo && w.u1 > hi ? Math.min(needLo, needHi) : w.u0 < lo ? needLo : w.u1 > hi ? needHi : 0;
    if (inside < need * (w.u1 - w.u0)) continue;
    if (out) out.u1 = w.u1;
    else out = { u0: w.u0, u1: w.u1 };
  }
  return out;
}

function mostTouched(line: TextLine, lo: number, hi: number): Word | null {
  let best: Word | null = null;
  let most = -Infinity;
  for (const w of line.words) {
    const inside = Math.min(hi, w.u1) - Math.max(lo, w.u0);
    if (inside > most) {
      most = inside;
      best = w;
    }
  }
  return most > 0 ? best : null;
}

/** Trecho de uma linha por onde a caneta passou, de lo a hi (infinito: até a ponta da linha). */
type Span = { line: TextLine; lo: number; hi: number };
/** forward: a caneta anda no sentido da leitura (a borda viva é a do fim). */
type Path = { spans: Span[]; forward: boolean; row: boolean };

/** Linhas entre onde a caneta desceu e onde está. */
function pathBetween(text: PageText, from: Spot, to: Spot): Path {
  const spans: Span[] = [];
  if (sameRow(from.line, to.line)) {
    // Na mesma altura: só o que ficou embaixo do caminho (mesmo passando de uma célula a outra).
    const lo = Math.min(from.u, to.u);
    const hi = Math.max(from.u, to.u);
    for (const line of text.lines) if (line === from.line || line === to.line || sameRow(line, from.line)) spans.push({ line, lo, hi });
    return { spans, forward: to.u >= from.u, row: true };
  }

  // Linhas diferentes: seleção contínua, na ordem de leitura.
  const sameColumn = gapOf(from.line, to.line) < 0;
  const at = (l: TextLine) => text.lines.indexOf(l);
  const forward = sameColumn ? center(from.line) > center(to.line) : at(from.line) < at(to.line);
  const [first, last] = forward ? [from, to] : [to, from];

  if (!sameColumn) {
    // De uma coluna para outra: a ordem em que o PDF escreveu o texto.
    for (let i = at(first.line); i <= at(last.line); i++) {
      const l = text.lines[i];
      if (l.dir !== first.line.dir) continue;
      spans.push({ line: l, lo: l === first.line ? first.u : -Infinity, hi: l === last.line ? last.u : Infinity });
    }
    return { spans, forward, row: false };
  }
  const u0 = Math.min(first.line.u0, last.line.u0);
  const u1 = Math.max(first.line.u1, last.line.u1);
  const top = center(first.line);
  const bottom = center(last.line);
  for (const l of text.lines) {
    if (l.dir !== first.line.dir) continue;
    const inFirst = l === first.line || sameRow(l, first.line);
    const inLast = l === last.line || sameRow(l, last.line);
    if (!inFirst && !inLast && !(center(l) < top && center(l) > bottom)) continue;
    // Fica na coluna: linhas ao lado, fora da largura do trecho, não entram.
    if (l !== first.line && l !== last.line && Math.min(l.u1, u1) - Math.max(l.u0, u0) < (l.u1 - l.u0) * 0.5) continue;
    spans.push({ line: l, lo: inFirst ? first.u : -Infinity, hi: inLast ? last.u : Infinity });
  }
  return { spans, forward, row: false };
}

/** O que cada linha pega, já no limite das palavras: é o grifo que fica gravado. */
function selectWords({ spans, forward, row }: Path, anchor: TextLine): Map<TextLine, Word> {
  const out = new Map<TextLine, Word>();
  const [needLo, needHi] = forward ? [NEED_START, NEED_END] : [NEED_END, NEED_START];
  for (const { line, lo, hi } of spans) {
    const w = covered(line, lo, hi, needLo, needHi);
    if (w) out.set(line, w);
  }
  if (row && !out.size && spans.length) {
    const w = mostTouched(anchor, spans[0].lo, spans[0].hi);
    if (w) out.set(anchor, w);
  }
  return out;
}

/** Borda do começo, na prévia: encaixa na primeira palavra que vai entrar, se a caneta já chegou a ela. */
function startEdge(line: TextLine, start: number, pen: number, forward: boolean): number {
  const s = forward ? 1 : -1;
  for (const w of forward ? line.words : [...line.words].reverse()) {
    const [near, far] = forward ? [w.u0, w.u1] : [w.u1, w.u0];
    if ((far - start) * s <= 0) continue;
    const inside = (start - near) * s > 0;
    if (inside && (far - start) * s < NEED_START * (w.u1 - w.u0)) continue;
    return inside || (pen - near) * s >= 0 ? near : start;
  }
  return start;
}

/**
 * Acompanha a caneta durante um grifo e diz quais palavras pegar.
 *
 * A linha não troca a qualquer desvio: a caneta precisa estar claramente em outra
 * linha (histerese), porque ninguém arrasta perfeitamente reto.
 */
export class HighlightTracker {
  private anchor: TextLine | null = null;
  private focus: TextLine | null = null;
  private locked = false;
  private sum = 0;
  private count = 0;
  private path: Path | null = null;
  private words = new Map<TextLine, Word>();

  /** reach: folga, em pontos, para achar a linha quando a caneta desce ao lado do texto. */
  constructor(
    private text: PageText,
    private from: Pt,
    private reach: number,
  ) {
    this.move(from);
  }

  private near(p: Pt, dir?: Dir): { line: TextLine; dist: number } | null {
    let best: { line: TextLine; dist: number } | null = null;
    for (const line of this.text.lines) {
      if (dir !== undefined && line.dir !== dir) continue;
      const { u, v } = toUV(p, line.dir);
      const aside = Math.max(0, line.u0 - u, u - line.u1);
      if (aside > Math.max(line.size * 3, this.reach)) continue;
      const dist = Math.abs(v - center(line)) + aside * 0.05;
      if (!best || dist < best.dist) best = { line, dist };
    }
    return best;
  }

  private find(p: Pt): TextLine | null {
    const hit = this.near(p);
    return hit && hit.dist <= height(hit.line) / 2 + Math.max(hit.line.size * 0.6, this.reach) ? hit.line : null;
  }

  /** null: não é texto, vale o grifo livre. */
  move(p: Pt): Bounds[] | null {
    if (!this.anchor) {
      // Começou fora do texto: vale a primeira linha que a caneta alcançar.
      this.anchor = this.focus = this.find(p);
      if (!this.anchor) return null;
    }
    const dir = this.anchor.dir;
    const start = toUV(this.from, dir);
    const now = toUV(p, dir);
    if (!this.locked) {
      // Nos primeiros milímetros, a altura média do arrasto corrige um toque na entrelinha.
      this.sum += now.v;
      this.count++;
      const du = Math.abs(now.u - start.u);
      const dv = Math.abs(now.v - start.v);
      if (dv > this.anchor.size && dv > du) this.locked = true;
      else {
        const mean = this.near(dir === 0 ? { x: p.x, y: this.sum / this.count } : p, dir);
        if (mean && !sameRow(mean.line, this.anchor) && mean.dist < height(mean.line) * 0.45) this.anchor = this.focus = mean.line;
        if (du > this.anchor.size * 1.5) this.locked = true;
      }
    }
    const cand = this.near(p, dir);
    const focus = this.focus!;
    if (cand && cand.line !== focus) {
      const away = Math.abs(now.v - center(focus)) - Math.abs(now.v - center(cand.line));
      if (sameRow(cand.line, focus) || away > height(focus) * 0.6) this.focus = cand.line;
    }
    this.path = pathBetween(this.text, { line: this.anchor, u: start.u }, { line: this.focus!, u: now.u });
    this.words = selectWords(this.path, this.anchor);
    if (!this.words.size && this.beside(start.u, now.u)) return null;
    return [...this.words].map(([l, w]) => lineRect(l, w.u0, w.u1));
  }

  /** A caneta desceu ao lado da linha e se afasta dela: o alvo é outro (uma nota na margem, uma figura). */
  private beside(from: number, to: number) {
    const { spans, row } = this.path!;
    return row && spans.every(({ line }) => (from >= line.u1 && to >= from) || (from <= line.u0 && to <= from));
  }

  /** Limites definitivos de cada linha (as mesmas faixas que move devolveu). */
  finals(): Map<unknown, [number, number]> {
    const out = new Map<unknown, [number, number]>();
    for (const [line, w] of this.words) out.set(line, [w.u0, w.u1]);
    return out;
  }

  /**
   * Faixas para mostrar enquanto a caneta anda: a borda viva fica na caneta (tip, que pode
   * ser um ponto previsto), sem esperar a palavra. px: pontos por pixel da tela.
   */
  strips(tip: Pt, px: number): Strip[] {
    if (!this.path || !this.anchor) return [];
    const { spans, forward } = this.path;
    const start = toUV(this.from, this.anchor.dir).u;
    const pen = toUV(tip, this.anchor.dir).u;
    const out: Strip[] = [];
    for (const { line, lo, hi } of spans) {
      if (lo >= line.u1 || hi <= line.u0) continue;
      const clamp = (u: number) => Math.min(line.u1, Math.max(line.u0, u));
      const begins = Number.isFinite(forward ? lo : hi);
      const ends = Number.isFinite(forward ? hi : lo);
      const [head, tail] = forward ? [line.u0, line.u1] : [line.u1, line.u0];
      const first = begins ? clamp(startEdge(line, start, ends ? pen : tail, forward)) : head;
      const end = ends ? clamp(pen) : tail;
      out.push({
        key: line,
        a: forward ? Math.min(first, end) : end,
        b: forward ? end : Math.max(first, end),
        live: ends ? (forward ? 'b' : 'a') : null,
        origin: begins ? clamp(start) : head,
        rect: (u0, u1) => lineRect(line, u0, u1),
        px,
      });
    }
    return out;
  }
}
