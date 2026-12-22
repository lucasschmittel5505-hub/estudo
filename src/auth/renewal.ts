/**
 * Decide se dá para renovar o acesso ao Google sozinho agora.
 *
 * O Google só devolve acesso novo passando pela página dele (a tela pisca e volta).
 * Por isso só vale a pena quando ninguém está usando o app: na biblioteca, sem nada
 * em gravação e sem toque recente. Função pura, coberta por testes.
 */
export const RENEW_BEFORE_MS = 5 * 60_000;
/** Tempo sem tocar na tela para considerar que o usuário não está no meio de algo. */
export const QUIET_TOUCH_MS = 20_000;

export type RenewalInput = {
  now: number;
  online: boolean;
  visible: boolean;
  /** Já entrou no Google alguma vez neste aparelho. */
  loggedInBefore: boolean;
  /** Quando o acesso atual vence (0 = já venceu ou foi recusado). */
  expiresAt: number;
  /** Está na biblioteca, sem PDF aberto nem outra janela por cima. */
  inLibrary: boolean;
  /** Há algo sendo gravado, enviado ou baixado. */
  busy: boolean;
  /** Último toque na tela (0 = ainda não tocou desde que abriu). */
  lastTouchAt: number;
  /** Já tentou desde que o app abriu. */
  triedThisOpen: boolean;
  /** Não tentar antes deste momento (depois de uma recusa ou de uma tentativa recente). */
  blockedUntil: number;
};

export function shouldRenewSilently(i: RenewalInput): boolean {
  if (!i.online || !i.visible || !i.loggedInBefore) return false;
  if (!i.inLibrary || i.busy || i.triedThisOpen) return false;
  if (i.now < i.blockedUntil) return false;
  if (i.expiresAt - i.now >= RENEW_BEFORE_MS) return false;
  return i.lastTouchAt === 0 || i.now - i.lastTouchAt >= QUIET_TOUCH_MS;
}

/** Quanto esperar antes de tentar sozinho de novo, conforme a resposta do Google. */
export function blockAfter(error: string | null): number {
  if (error === null) return 10 * 60_000;
  return /^(interaction_required|login_required|consent_required|account_selection_required|access_denied)$/.test(error)
    ? 6 * 3_600_000
    : 3_600_000;
}
