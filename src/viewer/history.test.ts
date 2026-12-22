import { expect, it } from 'vitest';

import { DocumentStore } from '../annotations/documentStore';
import type { Annotation } from '../annotations/model';
import { stepHistory, watchHistory } from './history';

const mark = (id: string, page: number): Annotation => ({ id, page, kind: 'highlight', color: '#ffe14d', rects: [[10, 20, 60, 34]], createdAt: 0 });

it('desfazer e refazer avisam a página e o lugar da mudança', () => {
  const ink = new DocumentStore();
  const seen: unknown[] = [];
  const stop = watchHistory(ink, 5, (page, area) => seen.push([page, area]));
  ink.add(mark('a', 1));
  ink.add(mark('b', 4));
  expect(seen).toEqual([]); // anotar não mexe na tela
  stepHistory(ink, 'undo');
  stepHistory(ink, 'undo');
  stepHistory(ink, 'redo');
  expect(seen).toEqual([4, 1, 1].map((p) => [p, [10, 20, 60, 34]]));
  stepHistory(ink, 'redo');
  stepHistory(ink, 'redo'); // nada a refazer
  expect(seen).toHaveLength(4);
  stop();
  stepHistory(ink, 'undo');
  expect(seen).toHaveLength(4);
  expect(ink.all()).toHaveLength(1);
});
