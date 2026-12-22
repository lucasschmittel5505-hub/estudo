/**
 * Tarefas que recarregam a página e por isso só rodam com o app parado: renovar o acesso
 * ao Google (na biblioteca, ou ao voltar para um PDF) e, só na biblioteca, trocar para a
 * versão nova do app.
 */
import { useEffect } from 'react';

import { googleReachable, hasLoggedInBefore, renewalBlockedUntil, startLogin, tokenExpiresAt } from './auth/googleAuth';
import { AWAY_MS, QUIET_TOUCH_MS, shouldRenewSilently, type RenewalInput } from './auth/renewal';
import type { Services } from './services';
import { applyUpdate, isUpdateReady } from './sync/appUpdate';
import { markLeaving } from './sync/resume';

const TICK_MS = 5000;

let lastTouchAt = 0;
let triedThisOpen = false;
let hiddenAt = 0;
/** O Google não respondeu: não pergunta de novo antes disto. */
let retryAt = 0;
for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => (lastTouchAt = Date.now()), { capture: true, passive: true });

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt >= AWAY_MS) {
    lastTouchAt = 0;
    triedThisOpen = false;
  }
});

export function useIdleChores(services: Services | null, screen: RenewalInput['screen'], enabled: boolean) {
  useEffect(() => {
    if (!services || screen === 'sheet') return;
    const canRenew = () =>
      enabled &&
      Date.now() >= retryAt &&
      shouldRenewSilently({
        now: Date.now(),
        online: navigator.onLine,
        visible: document.visibilityState === 'visible',
        loggedInBefore: hasLoggedInBefore(),
        expiresAt: tokenExpiresAt(),
        screen,
        busy: services.sync.getState().busy,
        lastTouchAt,
        triedThisOpen,
        blockedUntil: renewalBlockedUntil(),
      });
    let alive = true;
    const tick = async () => {
      const idle = lastTouchAt === 0 || Date.now() - lastTouchAt >= QUIET_TOUCH_MS;
      if (screen === 'library' && isUpdateReady() && idle && !services.sync.getState().busy) {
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
  }, [services, screen, enabled]);
}
