import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getAccessToken, handleRedirect, hasLoggedInBefore, invalidateToken, renewalBlockedUntil, startLogin } from './googleAuth';

let sentTo: URL;
const answer = (params: Record<string, string>) => {
  (location as { hash: string }).hash = `#${new URLSearchParams(params)}`;
  return handleRedirect();
};

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
  vi.stubGlobal('location', { origin: 'https://x', pathname: '/', search: '', hash: '', replace: (u: string) => (sentTo = new URL(u)) });
  vi.stubGlobal('history', { replaceState: () => undefined });
});

describe('ida e volta ao Google', () => {
  it('entra com o token devolvido', () => {
    startLogin();
    expect(sentTo.searchParams.get('prompt')).toBeNull();
    expect(answer({ access_token: 't', expires_in: '3600', state: sentTo.searchParams.get('state')! })).toBeNull();
    expect(getAccessToken()).toBe('t');
  });

  it('recusa resposta que não corresponde ao pedido', () => {
    startLogin();
    expect(answer({ access_token: 'falso', state: 'outro' })).toMatch(/inválida/);
    expect(getAccessToken()).toBeNull();
    expect(answer({ access_token: 'falso', state: 'undefined' })).toMatch(/inválida/);
    expect(getAccessToken()).toBeNull();
  });

  it('a renovação recusada não mostra erro, não desloga e segura novas tentativas', () => {
    startLogin();
    answer({ access_token: 't', expires_in: '3600', state: sentTo.searchParams.get('state')! });
    startLogin({ silent: true });
    expect(sentTo.searchParams.get('prompt')).toBe('none');
    expect(answer({ error: 'interaction_required', state: sentTo.searchParams.get('state')! })).toBeNull();
    expect(hasLoggedInBefore()).toBe(true);
    expect(renewalBlockedUntil()).toBeGreaterThan(Date.now() + 5 * 3_600_000);
  });

  it('se nem voltar do Google, também não entra em laço', () => {
    startLogin({ silent: true });
    expect(renewalBlockedUntil()).toBeGreaterThan(Date.now());
  });

  it('token recusado deixa de valer, mas não derruba um mais novo', () => {
    startLogin();
    answer({ access_token: 'novo', expires_in: '3600', state: sentTo.searchParams.get('state')! });
    invalidateToken('velho');
    expect(getAccessToken()).toBe('novo');
    invalidateToken('novo');
    expect(getAccessToken()).toBeNull();
    expect(hasLoggedInBefore()).toBe(true);
  });
});
