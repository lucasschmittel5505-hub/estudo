import { describe, expect, it } from 'vitest';

import { placeBack, renameInPlace, soft } from './model';

const at = (...ids: string[]) => ({ view: 'folder' as const, trail: ids.map((id) => ({ id, name: id })) });

describe('voltar na biblioteca', () => {
  it('da pasta e da subpasta, vai ao início; mais fundo, sobe um nível', () => {
    expect(placeBack(at('a'))).toEqual({ view: 'home' });
    expect(placeBack(at('a', 'b'))).toEqual({ view: 'home' });
    expect(placeBack(at('a', 'b', 'c'))).toEqual(at('a', 'b'));
    expect(placeBack({ view: 'recent' })).toEqual({ view: 'home' });
  });
});

describe('nomes', () => {
  it('pasta aberta acompanha o nome novo', () => {
    expect(renameInPlace(at('a', 'b'), 'a', 'Novo')).toEqual({ view: 'folder', trail: [{ id: 'a', name: 'Novo' }, { id: 'b', name: 'b' }] });
    const place = at('a');
    expect(renameInPlace(place, 'z', 'Novo')).toBe(place);
  });

  it('nome com sublinhado pode mudar de linha entre as palavras', () => {
    expect(soft('a_b.c d_')).toBe('a_\u200bb.\u200bc d_');
  });
});
