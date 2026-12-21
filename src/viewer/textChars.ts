/**
 * Letras de uma página com a posição de cada uma, para o grifo seguir o texto
 * (como selecionar texto): arrastar de uma letra a outra pinta tudo no meio,
 * passando de uma linha para a próxima.
 *
 * O pdf.js dá pedaços de texto com a largura total; a posição de cada letra é
 * estimada medindo o texto com a fonte equivalente e ajustando à largura real.
 */
import type { Bounds, Pt } from '../annotations/model';

type Item = { str: string; transform: number[]; width: number; height: number; fontName?: string };
type Style = { fontFamily?: string; ascent?: number; descent?: number; vertical?: boolean };

export type Glyph = { x0: number; x1: number; y0: number; y1: number; line: number; space: boolean };
export type PageText = { glyphs: Glyph[]; lines: { y0: number; y1: number; first: number; last: number }[] };

let measureCtx: CanvasRenderingContext2D | null = null;
function measurer() {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  return measureCtx!;
}

export function buildPageText(items: unknown[], styles: Record<string, Style> = {}): PageText {
  const glyphs: Glyph[] = [];
  const lines: PageText['lines'] = [];
  const m = measurer();
  let prevBase = NaN;
  let prevX1 = -Infinity;
  let prevH = 0;

  for (const raw of items) {
    const it = raw as Item;
    if (!it || typeof it.str !== 'string' || !it.str || !Array.isArray(it.transform) || !it.width) continue;
    const [a, b, , d, e, f] = it.transform;
    // Só texto na horizontal (texto girado fica de fora do grifo por letras).
    if (Math.abs(b) > Math.abs(a) * 0.05 || a <= 0) continue;
    const style = (it.fontName && styles[it.fontName]) || {};
    if (style.vertical) continue;
    const size = it.height || Math.abs(d) || Math.abs(a);
    if (!size) continue;
    const ascent = style.ascent && style.ascent > 0.5 ? style.ascent : 0.8;
    const descent = style.descent && style.descent < 0 ? Math.max(style.descent, -0.35) : -0.22;
    const y0 = f + descent * size;
    const y1 = f + ascent * size;

    // Nova linha quando a linha de base muda ou o texto volta para a esquerda.
    const newLine = !(Math.abs(f - prevBase) < Math.max(size, prevH) * 0.5 && e >= prevX1 - size * 0.5);
    if (newLine || lines.length === 0) lines.push({ y0, y1, first: glyphs.length, last: glyphs.length - 1 });
    const line = lines[lines.length - 1];
    line.y0 = Math.min(line.y0, y0);
    line.y1 = Math.max(line.y1, y1);

    m.font = `100px ${style.fontFamily || 'sans-serif'}`;
    const chars = Array.from(it.str);
    const full = m.measureText(it.str).width || chars.length;
    const k = it.width / full;
    let acc = '';
    let x = e;
    for (const ch of chars) {
      acc += ch;
      const next = e + m.measureText(acc).width * k;
      glyphs.push({ x0: x, x1: Math.max(next, x + 0.01), y0, y1, line: lines.length - 1, space: /\s/.test(ch) });
      x = next;
    }
    line.last = glyphs.length - 1;
    prevBase = f;
    prevX1 = e + it.width;
    prevH = size;
  }
  return { glyphs, lines };
}

/**
 * Letra mais perto do ponto: primeiro a linha (na altura do ponto), depois a posição
 * na linha. null se o ponto estiver longe de qualquer texto.
 * edge: arredonda para a borda mais perto (início ou fim do grifo).
 */
export function glyphAt(text: PageText, p: Pt, tolerance: number): number | null {
  let bestLine = -1;
  let bestDy = Infinity;
  text.lines.forEach((l, i) => {
    if (l.last < l.first) return;
    const gx0 = text.glyphs[l.first].x0;
    const gx1 = text.glyphs[l.last].x1;
    if (p.x < gx0 - tolerance * 3 || p.x > gx1 + tolerance * 3) return;
    const dy = p.y < l.y0 ? l.y0 - p.y : p.y > l.y1 ? p.y - l.y1 : 0;
    if (dy < bestDy) {
      bestDy = dy;
      bestLine = i;
    }
  });
  if (bestLine < 0 || bestDy > tolerance) return null;
  const l = text.lines[bestLine];
  for (let i = l.first; i <= l.last; i++) {
    const g = text.glyphs[i];
    if (p.x < (g.x0 + g.x1) / 2) return i;
  }
  return l.last + 1;
}

/**
 * Retângulos do grifo entre duas posições (um por linha), como uma seleção de texto.
 * byWord: as pontas encaixam no começo e no fim das palavras (como o PDF Expert no iPad).
 */
export function rangeRects(text: PageText, from: number, to: number, byWord = true): Bounds[] {
  const G = text.glyphs;
  let a = Math.max(0, Math.min(from, to));
  let b = Math.min(G.length - 1, Math.max(from, to) - 1);
  if (byWord && G.length) {
    if (b < a) b = a; // um toque dentro de uma palavra grifa a palavra
    while (a < b && G[a].space) a++;
    while (b > a && G[b].space) b--;
    while (a > 0 && !G[a - 1].space && G[a - 1].line === G[a].line && !G[a].space) a--;
    while (b < G.length - 1 && !G[b + 1].space && G[b + 1].line === G[b].line && !G[b].space) b++;
  }
  if (b < a) return [];
  const out: Bounds[] = [];
  let cur: Bounds | null = null;
  let curLine = -1;
  for (let i = a; i <= b; i++) {
    const g = text.glyphs[i];
    if (g.line !== curLine || !cur) {
      const l = text.lines[g.line];
      cur = [g.x0, l.y0, g.x1, l.y1];
      out.push(cur);
      curLine = g.line;
    } else {
      cur[0] = Math.min(cur[0], g.x0);
      cur[2] = Math.max(cur[2], g.x1);
    }
  }
  // Espaço sozinho no fim da linha não vale grifo.
  return out.filter((r) => r[2] - r[0] > 0.5);
}
