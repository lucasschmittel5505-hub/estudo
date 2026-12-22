import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('navigator', { userAgent: '', onLine: true });
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
const { placeBack } = await import('./LibraryScreen');

const at = (...ids: string[]) => ({ view: 'folder' as const, trail: ids.map((id) => ({ id, name: id })) });

describe('voltar na biblioteca', () => {
  it('da pasta e da subpasta, vai ao início; mais fundo, sobe um nível', () => {
    expect(placeBack(at('a'))).toEqual({ view: 'home' });
    expect(placeBack(at('a', 'b'))).toEqual({ view: 'home' });
    expect(placeBack(at('a', 'b', 'c'))).toEqual(at('a', 'b'));
    expect(placeBack({ view: 'recent' })).toEqual({ view: 'home' });
  });
});
