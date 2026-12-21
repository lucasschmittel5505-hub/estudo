import { PDFDocument } from 'pdf-lib';

import type { Stroke } from '../annotations/model';

export async function makePdf(pages = 2): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([595, 842]);
  return doc.save();
}

let n = 0;
export function makeStroke(page = 0, overrides: Partial<Stroke> = {}): Stroke {
  n++;
  return {
    id: `traco-${n}`,
    page,
    tool: 'pen',
    color: '#000000',
    width: 1.5,
    points: [
      { x: 100, y: 700, pressure: 0.5 },
      { x: 120, y: 710, pressure: 0.6 },
      { x: 150, y: 705, pressure: 0.5 },
    ],
    createdAt: Date.UTC(2026, 0, 1),
    ...overrides,
  };
}

let dbCount = 0;
export function uniqueDbName() {
  return `teste-${Date.now()}-${dbCount++}`;
}
