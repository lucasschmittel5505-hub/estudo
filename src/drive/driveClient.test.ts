import { afterEach, expect, it, vi } from 'vitest';

import { AuthError } from '../auth/googleAuth';
import { errorKind } from '../sync/errors';
import { HttpDriveClient } from './driveClient';

afterEach(() => vi.unstubAllGlobals());

const answer = (status: number, reason = '') =>
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: { message: 'x', errors: [{ reason }] } }), { status }));

it.each([
  [404, '', 'permanent'],
  [403, 'insufficientFilePermissions', 'permanent'],
  [403, 'storageQuotaExceeded', 'permanent'],
  [403, 'userRateLimitExceeded', 'retry'],
  [429, 'rateLimitExceeded', 'retry'],
  [500, '', 'retry'],
  [503, '', 'retry'],
])('resposta %i %s do Google: %s', async (status, reason, kind) => {
  answer(status, reason);
  const err = await new HttpDriveClient(() => 't').updateContent('a', new Uint8Array(1)).catch((e: unknown) => e);
  expect(errorKind(err)).toBe(kind);
});

it('401 descarta o token recusado e pede para entrar de novo', async () => {
  answer(401);
  const refused = vi.fn();
  await expect(new HttpDriveClient(() => 'velho', refused).getFile('a')).rejects.toBeInstanceOf(AuthError);
  expect(refused).toHaveBeenCalledWith('velho');
});

it('sem rede conta como falta de internet', async () => {
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('Load failed');
  });
  const err = await new HttpDriveClient(() => 't').getFile('a').catch((e: unknown) => e);
  expect(errorKind(err)).toBe('offline');
});
