/**
 * Tarefas que recarregam a página e por isso só rodam com o app parado na biblioteca:
 * renovar o acesso ao Google e trocar para a versão nova do app.
 */
import { useEffect } from 'react';

import { googleReachable, hasLoggedInBefore, renewalBlockedUntil, startLogin, tokenExpiresAt } from './auth/googleAuth';
import { QUIET_TOUCH_MS, shouldRenewSilently } from './auth/renewal';
import type { Services } from './services';
import { applyUpdate, isUpdateReady } from './sync/appUpdate';
import { markLeaving } from './sync/resume';

const TICK_MS = 5000;

let lastTouchAt = 0;
let triedThisOpen = false;
/** O Google não respondeu: não pergunta de novo antes disto. */
let retryAt = 0;
for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => (lastTouchAt = Date.now()), { capture: true, passive: true });

export function useIdleChores(services: Services | null, inLibrary: boolean, enabled: boolean) {
  useEffect(() => {
    if (!services || !inLibrary) return;
    const canRenew = () =>
      enabled &&
      Date.now() >= retryAt &&
      shouldRenewSilently({
        now: Date.now(),
        online: navigator.onLine,
        visible: document.visibilityState === 'visible',
        loggedInBefore: hasLoggedInBefore(),
        expiresAt: tokenExpiresAt(),
        inLibrary: true,
        busy: services.sync.getState().busy,
        lastTouchAt,
        triedThisOpen,
        blockedUntil: renewalBlockedUntil(),
      });
    let alive = true;
    const tick = async () => {
      const idle = lastTouchAt === 0 || Date.now() - lastTouchAt >= QUIET_TOUCH_MS;
      if (isUpdateReady() && idle && !services.sync.getState().busy) {
        markLeaving();
        applyUpdate();
      } else if (canRenew()) {
        retryAt = Date.now() + 60_000;
        // Sem resposta do Google, sair do app deixaria o usuário preso numa página de erro.
        if (!(await googleReachable()) || !alive) return;
        retryAt = 0;
        if (!canRenew()) return;
        triedThisOpen = true;
        markLeaving();
        startLogin({ silent: true });
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), TICK_MS);
    const onVisible = () => void tick();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [services, inLibrary, enabled]);
}
