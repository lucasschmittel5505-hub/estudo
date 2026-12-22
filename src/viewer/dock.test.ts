import { describe, expect, it, vi } from 'vitest';

vi.mock('../settings/settings', () => ({ updateSettings: () => undefined }));
const { dockAt } = await import('./dock');

describe('encaixe da barra de ferramentas', () => {
  it('cantos, bordas e, no meio da tela, a borda mais perto', () => {
    expect(dockAt(0.05, 0.05)).toBe('top-left');
    expect(dockAt(0.95, 0.95)).toBe('bottom-right');
    expect(dockAt(0.5, 0.1)).toBe('top');
    expect(dockAt(0.5, 0.9)).toBe('bottom');
    expect(dockAt(0.1, 0.5)).toBe('left');
    expect(dockAt(0.9, 0.5)).toBe('right');
    expect(dockAt(0.35, 0.5)).toBe('left');
    expect(dockAt(0.5, 0.3)).toBe('top');
  });
});
