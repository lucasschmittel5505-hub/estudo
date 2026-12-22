/** Classifica os erros da sincronização e os explica em linguagem simples. */
import { AuthError } from '../auth/googleAuth';
import { DriveHttpError } from '../drive/driveClient';
import { OutOfScopeError } from '../repo/scopeGuard';

/** O arquivo foi para a lixeira do Drive. */
export class TrashedError extends Error {
  constructor() {
    super('Este PDF está na lixeira do Drive. Restaure o arquivo para enviar as anotações; elas continuam guardadas neste aparelho.');
    this.name = 'TrashedError';
  }
}

/** Há anotações de páginas que não existem mais no PDF, e a versão antiga não está guardada. */
export class MissingPagesError extends Error {
  constructor() {
    super('Este PDF perdeu páginas que têm anotações suas. Elas continuam guardadas neste aparelho; restaure a versão anterior no Drive para enviar.');
    this.name = 'MissingPagesError';
  }
}

/**
 * auth: falta entrar no Google; offline: sem internet; retry: vale tentar de novo sozinho;
 * permanent: só adianta tentar depois que o usuário resolver algo.
 */
export type ErrorKind = 'auth' | 'offline' | 'retry' | 'permanent';

/** Erros que continuam iguais se tentar de novo (nomes, porque alguns vêm do worker). */
const PERMANENT = new Set(['ProtectedPdfError', 'UnreadablePdfError', 'TrashedError', 'OutOfScopeError', 'MissingPagesError', 'InvalidPDFException', 'PasswordException']);

export function errorKind(err: unknown): ErrorKind {
  if (err instanceof AuthError) return 'auth';
  if (err instanceof OutOfScopeError || (err instanceof Error && PERMANENT.has(err.name))) return 'permanent';
  if (err instanceof DriveHttpError) {
    if (err.status === 403) return /rate|limitExceeded/i.test(err.reason) && !/storage/i.test(err.reason) ? 'retry' : 'permanent';
    return err.status === 404 || err.status === 400 ? 'permanent' : 'retry';
  }
  // Falha de rede do fetch: TypeError no padrão; os tempos esgotados vêm como TimeoutError/AbortError.
  if (err instanceof TypeError || (err instanceof Error && /^(TimeoutError|AbortError|NetworkError)$/.test(err.name))) return 'offline';
  return 'retry';
}

export function friendlyMessage(err: unknown): string {
  const kind = errorKind(err);
  if (kind === 'auth') return 'Entre de novo no Google para enviar.';
  if (kind === 'offline') return 'Sem internet. As anotações estão guardadas neste aparelho.';
  if (err instanceof DriveHttpError) {
    if (err.status === 404) return 'Este PDF não existe mais no Drive. As anotações continuam guardadas neste aparelho.';
    if (/storage/i.test(err.reason)) return 'O seu Google Drive está sem espaço. As anotações continuam guardadas neste aparelho.';
    if (err.status === 403 && kind === 'permanent') return 'O Google não deixa alterar este PDF. As anotações continuam guardadas neste aparelho.';
    if (kind === 'retry') return 'O Google Drive não respondeu direito. O app tenta de novo sozinho.';
  }
  if (err instanceof Error && err.name === 'InvalidPDFException') return 'Este arquivo está danificado ou não é um PDF.';
  if (err instanceof Error && err.name === 'PasswordException') return 'Este PDF pede uma senha, e o app não abre PDFs com senha.';
  return err instanceof Error ? err.message : String(err);
}

/** O mesmo, para quando o PDF não abriu. */
export function openMessage(err: unknown): string {
  const kind = errorKind(err);
  if (kind === 'auth' || kind === 'offline') return 'Este PDF ainda não está guardado neste aparelho. Conecte à internet e ao Google para abrir.';
  if (err instanceof DriveHttpError && err.status === 404) return 'Este PDF não existe mais no Drive.';
  if (err instanceof DriveHttpError && kind === 'permanent') return 'O Google não deixa abrir este PDF.';
  if (err instanceof TrashedError) return 'Este PDF está na lixeira do Drive.';
  if (kind === 'retry') return 'Não deu para abrir este PDF agora. Volte e tente de novo em instantes.';
  return friendlyMessage(err);
}
