/**
 * Mantém a tela acesa enquanto se lê: uma página densa leva mais tempo que o bloqueio
 * automático do iPad. Sem toque nem rolagem por AWAKE_MS, deixa a tela apagar (bateria).
 */
import { useEffect } from 'react';

export const AWAKE_MS = 10 * 60_000;

export function keepAwake(lock: WakeLock | undefined, idleMs = AWAKE_MS): () => void {
  if (!lock) return () => undefined;
  let held: WakeLockSentinel | null = null;
  let asking = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = 0;

  const release = () => {
    void held?.release().catch(() => undefined);
    held = null;
  };
  const touch = () => {
    // A rolagem avisa a cada quadro: um por segundo basta.
    const now = Date.now();
    if (now - last < 1000 && held) return;
    last = now;
    clearTimeout(timer);
    timer = setTimeout(release, idleMs);
    if (held || asking || document.visibilityState !== 'visible') return;
    asking = true;
    lock
      .request('screen')
      .then((got) => {
        if (stopped) return void got.release().catch(() => undefined);
        held = got;
        // O sistema solta sozinho ao sair do app.
        got.addEventListener('release', () => held === got && (held = null));
      })
      .catch(() => undefined) // bateria fraca ou sem suporte: vale o bloqueio normal
      .finally(() => (asking = false));
  };
  const events = [
    [window, 'pointerdown'],
    [window, 'scroll'],
    [document, 'visibilitychange'],
  ] as const;
  for (const [on, type] of events) on.addEventListener(type, touch, { capture: true, passive: true });
  touch();
  return () => {
    stopped = true;
    clearTimeout(timer);
    for (const [on, type] of events) on.removeEventListener(type, touch, { capture: true });
    release();
  };
}

export const useAwake = () => useEffect(() => keepAwake(navigator.wakeLock), []);
