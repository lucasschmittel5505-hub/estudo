/** Um ponto do traço, em coordenadas da página do PDF (pontos tipográficos). */
export type InkPoint = { x: number; y: number; pressure: number };

export type Stroke = {
  id: string;
  /** Índice da página, começando em 0. */
  page: number;
  tool: 'pen';
  /** Cor no formato #rrggbb. */
  color: string;
  /** Espessura em pontos do PDF. */
  width: number;
  points: InkPoint[];
  createdAt: number;
};

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return [0, 0, 0];
  return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
}

export function strokeBounds(stroke: Stroke): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of stroke.points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const pad = stroke.width;
  return [minX - pad, minY - pad, maxX + pad, maxY + pad];
}
