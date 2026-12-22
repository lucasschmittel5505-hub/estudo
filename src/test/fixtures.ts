import { PDFDocument } from 'pdf-lib';

import type { Annotation, InkAnnotation } from '../annotations/model';
import { applyChanges, extractAnnotations } from '../annotations/pdfAnnotations';
import type { PdfEngine } from '../sync/saveService';

/** Grava e lê o PDF na própria linha do teste (no app isso roda num worker). */
export const directEngine: PdfEngine = { apply: applyChanges, extract: extractAnnotations };

export async function makePdf(pages = 2): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([595, 842]);
  return doc.save();
}

let n = 0;
export function nextId() {
  n++;
  return `a-${n}`;
}

export function makeInk(page = 0, overrides: Partial<InkAnnotation> = {}): InkAnnotation {
  return {
    id: nextId(),
    page,
    kind: 'ink',
    tool: 'pen',
    color: '#000000',
    width: 1.5,
    points: [
      { x: 100, y: 700, pressure: 0.5 },
      { x: 120, y: 710, pressure: 0.6 },
      { x: 150, y: 705, pressure: 0.5 },
    ],
    createdAt: Date.UTC(2026, 0, 1),
    rv: 2,
    ...overrides,
  };
}

export function sampleOfEveryKind(page = 0): Annotation[] {
  return [
    makeInk(page),
    makeInk(page, { tool: 'pencil', color: '#2255aa' }),
    makeInk(page, { tool: 'highlighter', color: '#ffd84d', width: 12 }),
    { id: nextId(), page, kind: 'shape', shape: 'rect', tool: 'pen', color: '#cc0000', width: 2, fill: true, points: [{ x: 50, y: 50 }, { x: 150, y: 120 }], createdAt: 1 },
    { id: nextId(), page, kind: 'shape', shape: 'arrow', tool: 'pen', color: '#000000', width: 2, fill: false, points: [{ x: 50, y: 300 }, { x: 200, y: 320 }], createdAt: 1 },
    { id: nextId(), page, kind: 'text', x: 60, y: 500, width: 200, fontSize: 12, color: '#000000', lines: ['Insuficiência cardíaca', 'ação → reação'], createdAt: 1 },
    { id: nextId(), page, kind: 'tape', color: '#7aa2f7', width: 14, points: [{ x: 300, y: 400 }, { x: 420, y: 400 }], createdAt: 1 },
    { id: nextId(), page, kind: 'highlight', color: '#ffe14d', rects: [[60, 600, 260, 614], [60, 584, 180, 598]], createdAt: 1 },
  ];
}

let dbCount = 0;
export function uniqueDbName() {
  return `teste-${Date.now()}-${dbCount++}`;
}
