import { afterEach, describe, expect, it, vi } from 'vitest';

import { pushBackStep, startBackGesture } from './backGesture';

/** Janela de mentira, com histórico: [entrada do Google, app]. */
function fakeWindow() {
  const stack: { page: string; state: unknown }[] = [{ page: 'google', state: null }, { page: 'app', state: null }];
  let i = 1;
  const win: Record<string, ((e: never) => void)[]> = {};
  const doc: Record<string, ((e: never) => void)[]> = {};
  const listen = (map: typeof win) => (type: string, fn: (e: never) => void) => void (map[type] ??= []).push(fn);
  const go = (n: number) => {
    i = Math.max(0, Math.min(stack.length - 1, i + n));
    if (stack[i].page === 'app') win.popstate?.forEach((fn) => fn({ state: stack[i].state } as never));
  };
  const w = {
    innerWidth: 1000,
    addEventListener: listen(win),
    document: { addEventListener: listen(doc) },
    history: {
      get state() {
        return stack[i].state;
      },
      pushState: (state: unknown) => {
        stack.splice(++i, stack.length, { page: 'app', state });
      },
      go,
    },
  };
  startBackGesture(w as never);
  return {
    page: () => stack[i].page,
    length: () => stack.length,
    swipe: () => go(-1),
    fire: (type: string, e: object = {}) => doc[type]?.forEach((fn) => fn(e as never)),
  };
}

let off: (() => void)[] = [];
afterEach(() => {
  off.forEach((fn) => fn());
  off = [];
});

describe('gesto de voltar', () => {
  it('nunca chega à página do Google, por mais que se repita', () => {
    const back = vi.fn();
    off.push(pushBackStep(back));
    const w = fakeWindow();
    w.fire('touchend');
    w.fire('click');
    for (let n = 1; n <= 5; n++) {
      w.swipe();
      expect(w.page()).toBe('app');
      expect(back).toHaveBeenCalledTimes(n);
    }
    w.fire('click');
    expect(w.length()).toBe(4); // o histórico não cresce com o uso
  });

  it('vale a tela mais de cima; ao fechar, a de baixo', () => {
    const [folder, sheet] = [vi.fn(), vi.fn()];
    off.push(pushBackStep(folder));
    const close = pushBackStep(sheet);
    const w = fakeWindow();
    w.fire('click');
    w.swipe();
    expect([folder.mock.calls.length, sheet.mock.calls.length]).toEqual([0, 1]);
    close();
    w.swipe();
    expect([folder.mock.calls.length, sheet.mock.calls.length]).toEqual([1, 1]);
  });

  it('antes do primeiro toque, a borda não passa; depois, sim', () => {
    const w = fakeWindow();
    const touch = (x: number) => ({ touches: [{ clientX: x }], cancelable: true, preventDefault: vi.fn() });
    const [edge, middle, later] = [touch(5), touch(500), touch(5)];
    w.fire('touchstart', edge);
    w.fire('touchstart', middle);
    w.fire('touchend');
    w.fire('touchstart', later);
    expect([edge, middle, later].map((e) => e.preventDefault.mock.calls.length)).toEqual([1, 0, 0]);
  });
});
