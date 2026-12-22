import { describe, expect, it } from 'vitest';

import { RestingHand } from './restingHand';

const at = (id: number, r = 12) => ({ id, x: 100, y: 100, r });

describe('mão apoiada para escrever', () => {
  it('o que estava na tela com a caneta é mão até sair', () => {
    const h = new RestingHand();
    h.hold([1]);
    h.keep([1]);
    expect(h.resting).toBe(true);
    h.keep([]);
    expect(h.resting).toBe(false);
  });

  it('o que encosta logo depois da caneta é mão; um dedo mais tarde, não', () => {
    const h = new RestingHand();
    h.look([at(1)], 100, true);
    expect(h.resting).toBe(true);
    h.keep([2]);
    h.look([at(2)], 400, true);
    expect(h.resting).toBe(false);
  });

  it('contato grande vale como mão por mais tempo, mas não para sempre', () => {
    const h = new RestingHand();
    h.look([at(1, 45)], 5000, true);
    expect(h.resting).toBe(false);
    h.look([at(1, 45)], 900, false);
    expect(h.resting).toBe(true);
  });

  it('dedo que já rolava quando o tempo era curto não vira mão ao se mexer', () => {
    const h = new RestingHand();
    h.look([at(1)], 200, false);
    expect(h.resting).toBe(false);
  });
});
