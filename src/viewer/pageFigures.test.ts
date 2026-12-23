import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { expect, it } from 'vitest';

import { figureBoxes } from './pageFigures';

const view = { transform: [1, 0, 0, -1, 0, 100], width: 100, height: 100 };
const run = (...ops: [number, unknown[]?][]) =>
  figureBoxes({ fnArray: ops.map((o) => o[0]), argsArray: ops.map((o) => o[1] ?? []) }, view).map((b) => [b.x0, b.y0, b.x1, b.y1].map((v) => Math.round(v * 100)));
const at = (x: number, y: number, w: number, h: number): [number, unknown[]] => [OPS.transform, [w, 0, 0, h, x, y]];
const image: [number, unknown[]] = [OPS.paintImageXObject, ['img']];

it('imagem solta, e depois outra fora do deslocamento da primeira', () => {
  expect(run([OPS.save], at(10, 20, 30, 40), image, [OPS.restore], at(50, 0, 10, 10), image)).toEqual([
    [10, 40, 40, 80],
    [50, 90, 60, 100],
  ]);
});

it('dentro de um grupo transparente, a posição é a da página', () => {
  const group = { matrix: [1, 0, 0, 1, 20, 10], bbox: [0, 0, 50, 50] };
  expect(run([OPS.beginGroup, [group]], [OPS.paintFormXObjectBegin, [group.matrix, null]], at(5, 5, 20, 20), image, [OPS.paintFormXObjectEnd], [OPS.endGroup, [group]])).toEqual([[25, 65, 45, 85]]);
});

it('foto cortada pelo programa de slides: vale só a parte que aparece', () => {
  expect(run([OPS.save], [OPS.clip], [OPS.constructPath, [OPS.endPath, [null], [20, 20, 40, 40]]], at(0, 0, 100, 100), image, [OPS.restore])).toEqual([[20, 60, 40, 80]]);
});

it('imagem que só serve de máscara não é figura', () => {
  const mask = { smask: {}, bbox: null };
  expect(run([OPS.beginGroup, [mask]], at(0, 0, 50, 50), image, [OPS.endGroup, [mask]], at(0, 0, 10, 10), image)).toEqual([[0, 90, 10, 100]]);
});

it('página girada', () => {
  const turned = { transform: [0, 1, 1, 0, 0, 0], width: 100, height: 100 };
  const [b] = figureBoxes({ fnArray: [OPS.transform, OPS.paintImageXObject], argsArray: [[30, 0, 0, 10, 20, 50], ['i']] }, turned);
  expect([b.x0, b.y0, b.x1, b.y1].map((v) => Math.round(v * 100))).toEqual([50, 20, 60, 50]);
});
