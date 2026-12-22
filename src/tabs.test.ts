import { describe, expect, it } from 'vitest';

import { addTab, closeTab, keepInRoots, MAX_TABS, tabNames, type OpenTab } from './tabs';

const tab = (id: string, rootId = 'r'): OpenTab => ({
  entry: { kind: 'pdf', id, name: `${id}.pdf`, parentId: 'p', modifiedTime: '' } as OpenTab['entry'],
  ctx: { rootId, path: [] },
});
const ids = (tabs: OpenTab[]) => tabs.map((t) => t.entry.id).join('');
const open = (s: string) => [...s].reduce((tabs, id, i) => addTab(tabs, tab(id), i + 1), [] as OpenTab[]);

describe('abas', () => {
  it('PDF novo entra no fim; já aberto fica no lugar', () => {
    expect(ids(open('abc'))).toBe('abc');
    expect(ids(open('abca'))).toBe('abc');
  });
  it('no limite, sai a usada há mais tempo e nunca a que acabou de abrir', () => {
    const full = open('abcdefgh');
    expect(full).toHaveLength(MAX_TABS);
    expect(ids(addTab(addTab(full, tab('a'), 50), tab('i'), 51))).toBe('acdefghi');
  });
  it('fechar passa para a seguinte e, na ponta, para a anterior', () => {
    expect(closeTab(open('abc'), 'b').next?.entry.id).toBe('c');
    expect(closeTab(open('abc'), 'c').next?.entry.id).toBe('b');
    expect(closeTab(open('a'), 'a')).toEqual({ tabs: [], next: null });
  });
  it('começo repetido sai do nome; o resto fica', () => {
    expect(tabNames(['Resumo LS - Queimaduras', 'Resumo LS - Cicatrização', 'Hanseníase - Resumo LS', 'Caderno'])).toEqual(['Queimaduras', 'Cicatrização', 'Hanseníase - Resumo LS', 'Caderno']);
  });
  it('pasta tirada do app leva as abas dela', () => {
    expect(ids(keepInRoots([tab('a', 'x'), tab('b', 'y')], [{ id: 'y' }]))).toBe('b');
  });
});
