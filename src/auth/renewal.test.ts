import { describe, expect, it } from 'vitest';

import { blockAfter, QUIET_TOUCH_MS, shouldRenewSilently, type RenewalInput } from './renewal';

const now = 1_000_000_000;
const ok: RenewalInput = {
  now,
  online: true,
  visible: true,
  loggedInBefore: true,
  expiresAt: 0,
  screen: 'library',
  busy: false,
  lastTouchAt: 0,
  triedThisOpen: false,
  blockedUntil: 0,
};

describe('renovar o acesso ao Google sozinho', () => {
  it('ao abrir com o acesso vencido, ou a menos de 25 minutos do fim', () => {
    expect(shouldRenewSilently(ok)).toBe(true);
    expect(shouldRenewSilently({ ...ok, expiresAt: now + 24 * 60_000 })).toBe(true);
    expect(shouldRenewSilently({ ...ok, expiresAt: now + 26 * 60_000 })).toBe(false);
  });

  it.each<[string, Partial<RenewalInput>]>([
    ['sem internet', { online: false }],
    ['app em segundo plano', { visible: false }],
    ['nunca entrou', { loggedInBefore: false }],
    ['com uma janela por cima', { screen: 'sheet' }],
    ['lendo um PDF, mesmo parado há muito tempo', { screen: 'reader', lastTouchAt: now - 3_600_000 }],
    ['gravando algo', { busy: true }],
    ['acabou de tocar na tela', { lastTouchAt: now - QUIET_TOUCH_MS + 1 }],
    ['já tentou nesta abertura', { triedThisOpen: true }],
    ['recusado há pouco', { blockedUntil: now + 1 }],
  ])('nunca quando: %s', (_name, patch) => {
    expect(shouldRenewSilently({ ...ok, ...patch })).toBe(false);
  });

  it('com PDF aberto, só ao chegar, antes do primeiro toque', () => {
    expect(shouldRenewSilently({ ...ok, screen: 'reader' })).toBe(true);
  });

  it('volta a poder quando o usuário para de tocar', () => {
    expect(shouldRenewSilently({ ...ok, lastTouchAt: now - QUIET_TOUCH_MS })).toBe(true);
  });

  it('se o Google pedir a presença do usuário, só tenta de novo horas depois', () => {
    for (const e of ['interaction_required', 'login_required', 'consent_required']) expect(blockAfter(e)).toBeGreaterThanOrEqual(6 * 3_600_000);
    expect(blockAfter(null)).toBeLessThan(3_600_000);
  });
});
