import { describe, expect, it } from 'vitest';

import type { SyncState } from '../sync/contracts';
import { describeSync } from './syncLook';

const calm: SyncState = { online: true, connected: true, busy: false, pendingCount: 0, lastSyncAt: Date.now(), problem: null };
const tone = (s: Partial<SyncState>, ...rest: [number?, Parameters<typeof describeSync>[2]?, boolean?]) => describeSync({ ...calm, ...s }, rest[0] ?? 0, rest[1], rest[2]).tone;

describe('rodinha da sincronização', () => {
  it('fica verde só com tudo confirmado', () => {
    expect(tone({})).toBe('ok');
    expect(tone({}, 0, { kind: 'sent' })).toBe('ok');
    expect(tone({ pendingCount: 1 })).toBe('wait');
    expect(tone({ online: false })).toBe('wait');
    expect(tone({ lastSyncAt: null })).toBe('wait');
    expect(tone({}, 0, { kind: 'local' })).toBe('wait');
    expect(tone({}, 0, { kind: 'idle' }, true)).toBe('wait');
    expect(tone({ busy: true })).toBe('busy');
    expect(tone({}, 0, { kind: 'sending' })).toBe('busy');
  });

  it('pede para conectar, e mostra erro quando há o que resolver', () => {
    expect(tone({ connected: false, pendingCount: 2 })).toBe('connect');
    expect(tone({}, 0, { kind: 'error', message: '', needsLogin: true })).toBe('connect');
    expect(tone({ pendingCount: 1 }, 1)).toBe('error');
    expect(tone({ problem: 'Falta espaço.' })).toBe('error');
    expect(tone({ online: false }, 0, { kind: 'error', message: 'Não deu para gravar.', needsLogin: false })).toBe('error');
  });
});
