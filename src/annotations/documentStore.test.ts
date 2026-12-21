import { describe, expect, it } from 'vitest';

import { makeInk } from '../test/fixtures';
import { DocumentStore } from './documentStore';

describe('desfazer e refazer', () => {
  it('desfaz e refaz desenhar, apagar e mover', () => {
    const store = new DocumentStore([], true);
    const a = makeInk(0);
    store.add(a);
    const moved = { ...a, points: a.points.map((p) => ({ ...p, x: p.x + 10 })) };
    store.replace([a.id], [moved]);
    store.remove([a.id]);
    expect(store.all()).toEqual([]);

    store.undo();
    expect(store.all()).toEqual([moved]);
    store.undo();
    expect(store.all()).toEqual([a]);
    store.redo();
    expect(store.all()).toEqual([moved]);
  });

  it('cada mudança sobe a revisão', () => {
    const store = new DocumentStore();
    const r0 = store.revision;
    store.add(makeInk(0));
    store.undo();
    expect(store.revision).toBe(r0 + 2);
  });

  it('anotações antigas do PDF entram sem virar passo de desfazer', () => {
    const store = new DocumentStore([], false);
    store.loadExisting([makeInk(0)]);
    expect(store.complete).toBe(true);
    expect(store.canUndo()).toBe(false);
    expect(store.all()).toHaveLength(1);
  });

  it('avisa só a página afetada', () => {
    const store = new DocumentStore();
    let page0 = 0;
    let page1 = 0;
    store.subscribePage(0, () => page0++);
    store.subscribePage(1, () => page1++);
    store.add(makeInk(1));
    expect([page0, page1]).toEqual([0, 1]);
  });

  it('várias mudanças num arraste viram um passo só de desfazer', () => {
    const store = new DocumentStore([], true);
    const a = makeInk(0);
    store.add(a);
    const b = store.batch();
    let cur = a;
    for (let i = 1; i <= 5; i++) {
      const next = { ...cur, points: cur.points.map((p) => ({ ...p, x: p.x + 1 })) };
      b.replace([cur.id], [next]);
      cur = next;
    }
    b.commit();
    expect((store.get(a.id) as typeof a).points[0].x).toBe(a.points[0].x + 5);
    store.undo();
    expect(store.get(a.id)).toEqual(a);
  });
});
