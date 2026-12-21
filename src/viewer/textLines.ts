/** Linhas de texto de uma página (para o marca-texto grudar na linha). */
import type { TextLineBox } from '../annotations/geometry';

type Item = { str: string; transform: number[]; width: number; height: number };

export function textLineBoxes(items: unknown[]): TextLineBox[] {
  const boxes: TextLineBox[] = [];
  for (const raw of items) {
    const it = raw as Item;
    if (!it || typeof it.str !== 'string' || !it.str.trim() || !Array.isArray(it.transform)) continue;
    const h = it.height || Math.hypot(it.transform[2], it.transform[3]);
    const x = it.transform[4];
    const base = it.transform[5];
    if (!h || !it.width) continue;
    boxes.push({ x0: x, x1: x + it.width, y0: base - h * 0.22, y1: base + h * 0.82 });
  }
  // Junta pedaços vizinhos na mesma linha.
  boxes.sort((a, b) => b.y0 - a.y0 || a.x0 - b.x0);
  const lines: TextLineBox[] = [];
  for (const b of boxes) {
    const last = lines[lines.length - 1];
    const h = b.y1 - b.y0;
    if (last && Math.abs(last.y0 - b.y0) < h * 0.3 && b.x0 - last.x1 < h * 1.2) {
      last.x1 = Math.max(last.x1, b.x1);
      last.y1 = Math.max(last.y1, b.y1);
      last.y0 = Math.min(last.y0, b.y0);
    } else lines.push({ ...b });
  }
  return lines;
}
