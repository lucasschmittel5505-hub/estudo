/**
 * O que o app adianta com a tela parada, para o toque seguinte não esperar: o leitor é um
 * pedaço à parte do programa e o pdf.js roda num processo próprio, que demora a ligar.
 */
import { useEffect } from 'react';

import { part } from './ui/part';

/** Depois de a biblioteca aparecer. */
const SETTLE_MS = 1200;

// O leitor (pdf.js e pdf-lib) só carrega quando faz falta: a biblioteca abre mais rápido.
export const Reader = part(
  () => import('./viewer/ReaderScreen').then((m) => m.ReaderScreen),
  <div className="center-message full">
    <div className="spinner" />
  </div>,
);
export const Settings = part(() => import('./settings/SettingsSheet').then((m) => m.SettingsSheet));

export async function warmReader() {
  const [{ warmPdf }] = await Promise.all([import('./viewer/pdfjs'), Reader.load()]);
  warmPdf();
}

export function useWarmReader(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      void warmReader().catch(() => undefined);
      void Settings.load().catch(() => undefined);
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [ready]);
}

/** A janela do caderno abriu: liga também quem faz o PDF. */
export function warmForNotebook() {
  void warmReader().catch(() => undefined);
  void import('./workers/pdfWorkerClient').then((m) => m.warmWorker(), () => undefined);
}
