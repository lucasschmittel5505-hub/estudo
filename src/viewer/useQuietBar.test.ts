import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { activity } from './activity';
import { BACK_AFTER_MS, QUIET_AFTER_MS, watchPen } from './useQuietBar';

function bar() {
  let quiet = false;
  let touch: () => void = () => undefined;
  const el = {
    toggleAttribute: (_: string, on: boolean) => (quiet = on),
    addEventListener: (_: string, fn: () => void) => (touch = fn),
    removeEventListener: () => undefined,
  };
  return { el: el as unknown as HTMLElement, isQuiet: () => quiet, touch: () => touch() };
}
const stroke = (ms: number) => {
  activity.penStart();
  vi.advanceTimersByTime(ms);
  activity.penEnd();
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('clareia ao escrever, não pisca entre as palavras e volta depois', () => {
  const b = bar();
  const stop = watchPen(b.el);
  stroke(QUIET_AFTER_MS + 100);
  expect(b.isQuiet()).toBe(true);
  vi.advanceTimersByTime(BACK_AFTER_MS - 100);
  expect(b.isQuiet()).toBe(true);
  stroke(50);
  vi.advanceTimersByTime(BACK_AFTER_MS - 100);
  expect(b.isQuiet()).toBe(true);
  vi.advanceTimersByTime(200);
  expect(b.isQuiet()).toBe(false);
  stop();
});

it('um ponto não mexe nela, e um toque na barra a traz na hora', () => {
  const b = bar();
  const stop = watchPen(b.el);
  stroke(30);
  vi.advanceTimersByTime(300);
  expect(b.isQuiet()).toBe(false);
  stroke(QUIET_AFTER_MS + 100);
  b.touch();
  expect(b.isQuiet()).toBe(false);
  stop();
});
