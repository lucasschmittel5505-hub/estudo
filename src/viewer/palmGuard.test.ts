import { describe, expect, it, vi } from 'vitest';

import { createPalmGuard } from './palmGuard';

/** Um toque na barra; devolve se o botão recebeu o clique. */
function press({ type = 'touch', radius = 10, since = 1e6, fingers = 1, grows = 0 } = {}) {
  const guard = createPalmGuard(() => since);
  const stop = () => ({ stopPropagation: vi.fn(), preventDefault: vi.fn() });
  const touches = (r: number) => ({ nativeEvent: { touches: Array.from({ length: fingers }, () => ({ radiusX: r, radiusY: r })) } }) as never;
  guard.onPointerDownCapture({ pointerType: type, width: radius * 2, height: radius * 2, ...stop() } as never);
  if (type === 'touch') {
    guard.onTouchStartCapture(touches(radius));
    if (grows) guard.onTouchMoveCapture(touches(grows));
  }
  const click = stop();
  guard.onClickCapture(click);
  return click.stopPropagation.mock.calls.length === 0;
}

describe('mão encostando na barra', () => {
  it('dedo de propósito vale', () => {
    expect(press()).toBe(true);
    expect(press({ since: 800 })).toBe(true);
  });
  it('a caneta vale mesmo logo depois de escrever', () => {
    expect(press({ type: 'pen', since: 50 })).toBe(true);
  });
  it('mão logo depois do traço, palma larga ou vários contatos não valem', () => {
    for (const since of [0, 200, 650]) expect(press({ since })).toBe(false);
    expect(press({ radius: 40 })).toBe(false);
    expect(press({ grows: 45 })).toBe(false);
    expect(press({ fingers: 2 })).toBe(false);
  });
  it('um toque recusado não trava o seguinte', () => {
    let since = 100;
    const guard = createPalmGuard(() => since);
    const ev = () => ({ pointerType: 'touch', width: 20, height: 20, stopPropagation: vi.fn(), preventDefault: vi.fn() });
    guard.onPointerDownCapture(ev() as never);
    since = 2000;
    guard.onPointerDownCapture(ev() as never);
    const click = ev();
    guard.onClickCapture(click);
    expect(click.stopPropagation).not.toHaveBeenCalled();
  });
});
