import { afterEach, expect, it, vi } from 'vitest';

import { activity } from './activity';
import { enqueue, PRIORITY } from './renderQueue';

const never = () => new Promise<void>(() => undefined);
const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => vi.useRealTimers());

it('trocar de aba no meio de uma leitura que nunca responde não segura a página da outra aba', async () => {
  // O PDF grande foi fechado enquanto o pdf.js lia o texto dele: a resposta nunca vem.
  const close = enqueue(() => PRIORITY.text, never);
  await tick();
  const draw = vi.fn(async () => undefined);
  enqueue(() => PRIORITY.sharp, draw);
  await tick();
  expect(draw).not.toHaveBeenCalled();
  close();
  await tick();
  expect(draw).toHaveBeenCalledOnce();
});

it('uma tarefa que trava com o PDF aberto deixa as outras passarem', async () => {
  vi.useFakeTimers();
  const close = enqueue(() => PRIORITY.text, never);
  await vi.advanceTimersByTimeAsync(0);
  const draw = vi.fn(async () => undefined);
  enqueue(() => PRIORITY.sharp, draw);
  await vi.advanceTimersByTimeAsync(25_000);
  expect(draw).toHaveBeenCalledOnce();
  close();
});

it('uma por vez, a mais urgente primeiro, e nada durante o traço', async () => {
  const order: string[] = [];
  let free = () => undefined as void;
  enqueue(() => PRIORITY.near, () => new Promise<void>((r) => (order.push('a'), (free = r))));
  await tick();
  enqueue(() => PRIORITY.thumb, async () => void order.push('miniatura'));
  enqueue(() => PRIORITY.sharp, async () => void order.push('página'));
  await tick();
  expect(order).toEqual(['a']);
  free();
  await tick();
  expect(order).toEqual(['a', 'página', 'miniatura']);

  activity.penStart();
  enqueue(() => PRIORITY.sharp, async () => void order.push('depois'));
  await tick();
  expect(order).not.toContain('depois');
  activity.penEnd();
  await new Promise((r) => setTimeout(r, 420));
  expect(order).toContain('depois');
});
