/**
 * Versão nova do app: baixada por trás, só entra quando o app pede (na biblioteca,
 * parado). Trocar recarrega a página, então nunca pode ser no meio do uso.
 */
import { registerSW } from 'virtual:pwa-register';

const CHECK_EVERY_MS = 15 * 60_000;

let ready = false;
let reload: (() => Promise<void>) | null = null;

export function startAppUpdates(): void {
  let registration: ServiceWorkerRegistration | undefined;
  let lastCheck = Date.now();
  reload = registerSW({
    immediate: true,
    onNeedRefresh: () => (ready = true),
    onRegisteredSW: (_url, r) => (registration = r),
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !navigator.onLine || Date.now() - lastCheck < CHECK_EVERY_MS) return;
    lastCheck = Date.now();
    void registration?.update().catch(() => undefined);
  });
  // Sobra de versões anteriores do app.
  void globalThis.caches?.delete('pdfjs-recursos').catch(() => undefined);
}

export const isUpdateReady = () => ready;

/** Troca para a versão nova (a página recarrega sozinha em seguida). */
export function applyUpdate(): void {
  ready = false;
  void reload?.();
}
