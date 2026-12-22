/**
 * Quando enviar ao Drive o que foi anotado. O PDF inteiro sobe a cada envio: os leves vão
 * logo depois de uma pausa curta, os pesados esperam mais (internet e bateria).
 */
const MB = 1024 * 1024;
const IDLE_MIN_MS = 3000;
const IDLE_MAX_MS = 8000;
/** Quem escreve sem parar também envia, de tempos em tempos. */
export const UPLOAD_MAX_WAIT_MS = 60_000;

/** Pausa sem anotar antes de enviar: 3 s até 5 MB, subindo até 8 s nos de 30 MB ou mais. */
export function uploadIdle(bytes: number): number {
  const k = Math.min(1, Math.max(0, (bytes / MB - 5) / 25));
  return Math.round(IDLE_MIN_MS + (IDLE_MAX_MS - IDLE_MIN_MS) * k);
}

/** Quanto falta para enviar, a contar de agora. waitingSince: a anotação mais antiga por enviar. */
export function uploadDelay(idle: number, waitingSince: number, now: number): number {
  return Math.max(0, Math.min(idle, waitingSince + UPLOAD_MAX_WAIT_MS - now));
}
