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

  it('os botões já veem o estado certo no aviso', () => {
    const store = new DocumentStore([], true);
    store.add(makeInk(0));
    store.add(makeInk(0));
    let seen: boolean[] = [];
    store.subscribe(() => (seen = [store.canUndo(), store.canRedo()]));
    store.undo();
    expect(seen).toEqual([true, true]);
    store.undo();
    expect(seen).toEqual([false, true]);
    store.redo();
    expect(seen).toEqual([true, true]);
    store.redo();
    expect(seen).toEqual([true, false]);
  });

  it('cada mudança sobe a revisão', () => {
    const store = new DocumentStore();
    const r0 = store.revision;
    store.add(makeInk(0));
    store.undo();
    expect(store.revision).toBe(r0 + 2);
  });

  it('anotações do PDF entram sem virar passo de desfazer', () => {
    const store = new DocumentStore([], false);
    store.loadFromFile([makeInk(0)]);
    expect(store.complete).toBe(true);
    expect(store.canUndo()).toBe(false);
    expect(store.all()).toHaveLength(1);
    expect(store.changes()).toEqual({ upserts: [], deletes: [] });
  });

  it('sabe exatamente o que mudou desde o arquivo do Drive', () => {
    const store = new DocumentStore([], false);
    const old = makeInk(0);
    const gone = makeInk(0);
    const foreign = { ...makeInk(0), id: 'ext:12R', foreign: 'Ink:1,2,3,4' };
    store.loadFromFile([old, gone, foreign]);
    const fresh = makeInk(1);
    store.add(fresh);
    store.remove([gone.id, foreign.id]);
    const ch = store.changes();
    expect(ch.upserts).toEqual([fresh]);
    expect(ch.deletes).toEqual([{ id: gone.id }, { id: 'ext:12R', sig: 'Ink:1,2,3,4' }]);

    store.markSynced(ch);
    expect(store.changes()).toEqual({ upserts: [], deletes: [] });
  });

  it('traços com desenho antigo vão junto no próximo envio, e só se houver envio', () => {
    const store = new DocumentStore([], false);
    const old = makeInk(0, { rv: undefined });
    store.loadFromFile([old]);
    expect(store.changes()).toEqual({ upserts: [], deletes: [] });
    const fresh = makeInk(0);
    store.add(fresh);
    const ch = store.changes();
    expect(ch.upserts.map((a) => [a.id, a.rv])).toEqual([[fresh.id, 2], [old.id, 2]]);
    store.markSynced(ch);
    expect(store.changes()).toEqual({ upserts: [], deletes: [] });
  });

  it('mudanças guardadas no aparelho voltam por cima do arquivo', () => {
    const store = new DocumentStore([], false);
    const a = makeInk(0);
    const b = makeInk(0);
    store.loadFromFile([a], { upserts: [b], deletes: [{ id: a.id }] });
    expect(store.all()).toEqual([b]);
    expect(store.changes()).toEqual({ upserts: [b], deletes: [{ id: a.id }] });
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
