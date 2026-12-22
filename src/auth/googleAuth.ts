/**
 * Login com o Google por redirecionamento (fluxo de token para apps no navegador).
 *
 * Usa redirecionamento em vez de janela pop-up porque o app instalado na tela de
 * início do iPad lida mal com pop-ups. O token vale cerca de 1 hora. Perto de vencer,
 * o app tenta renovar sozinho (prompt=none, ver renewal.ts); se o Google não deixar,
 * tudo continua funcionando no aparelho e o usuário entra de novo quando quiser.
 */
import { DRIVE_SCOPE, GOOGLE_CLIENT_ID } from '../config';
import { blockAfter } from './renewal';

const TOKEN_KEY = 'estudo.token';
/** Em localStorage: no app instalado, o sessionStorage pode se perder na ida ao Google. */
const STATE_KEY = 'estudo.oauthState';
const RENEWAL_KEY = 'estudo.renewal';
const HINT_KEY = 'estudo.loginHint';
const MARGIN_MS = 60_000;
const STATE_TTL_MS = 15 * 60_000;

type StoredToken = { accessToken: string; expiresAt: number };
type StoredState = { state: string; silent: boolean; createdAt: number };

function readJson<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}

export class AuthError extends Error {
  constructor(message = 'É preciso entrar com o Google de novo.') {
    super(message);
    this.name = 'AuthError';
  }
}

export function isConfigured(): boolean {
  return GOOGLE_CLIENT_ID.length > 0;
}

function redirectUri(): string {
  return `${location.origin}${import.meta.env.BASE_URL}`;
}

/**
 * Leva o usuário à tela de login do Google. Com silent, pede a renovação sem mostrar
 * nada: o Google volta na hora, com o acesso novo ou com um erro.
 */
export function startLogin(options: { silent?: boolean } = {}): void {
  const silent = options.silent === true;
  const state = crypto.randomUUID();
  localStorage.setItem(STATE_KEY, JSON.stringify({ state, silent, createdAt: Date.now() } satisfies StoredState));
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: DRIVE_SCOPE,
    include_granted_scopes: 'true',
    state,
  });
  const hint = localStorage.getItem(HINT_KEY);
  if (hint) params.set('login_hint', hint);
  if (silent) {
    params.set('prompt', 'none');
    // Se o app nem voltar do Google, também conta como recusa por um tempo.
    blockRenewal(3_600_000);
  }
  // replace: o Google toma o lugar desta página no histórico, em vez de deixá-la para trás.
  location.replace(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
}

/**
 * Lê a resposta do Google na volta do login (vem depois do "#" no endereço).
 * Retorna uma mensagem de erro, se houver. Falha na renovação automática não gera
 * mensagem: o app só fica desconectado.
 */
export function handleRedirect(): string | null {
  const params = new URLSearchParams(location.hash.slice(1));
  if (!params.has('access_token') && !params.has('error')) return null;
  history.replaceState(null, '', location.pathname + location.search);

  const expected = readJson<StoredState>(STATE_KEY);
  localStorage.removeItem(STATE_KEY);
  const valid = !!expected && params.get('state') === expected.state && Date.now() - expected.createdAt < STATE_TTL_MS;
  const error = params.get('error');
  if (!valid) return 'Resposta de login inválida. Tente de novo.';
  if (expected.silent) blockRenewal(blockAfter(error));
  if (error) return expected.silent ? null : `O Google recusou o login (${error}).`;

  const accessToken = params.get('access_token');
  const expiresIn = Number(params.get('expires_in') ?? '3600');
  if (!accessToken) return 'O Google não devolveu o acesso. Tente de novo.';
  const token: StoredToken = { accessToken, expiresAt: Date.now() + expiresIn * 1000 };
  localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
  if (!expected.silent) localStorage.removeItem(RENEWAL_KEY);
  return null;
}

function blockRenewal(ms: number) {
  localStorage.setItem(RENEWAL_KEY, String(Date.now() + ms));
}

export function renewalBlockedUntil(): number {
  return Number(localStorage.getItem(RENEWAL_KEY) ?? 0) || 0;
}

/** Quando o acesso vence (0 = não há acesso). */
export function tokenExpiresAt(): number {
  const token = readJson<StoredToken>(TOKEN_KEY);
  return token?.accessToken ? token.expiresAt : 0;
}

/** Token válido, ou null se for preciso entrar de novo. */
export function getAccessToken(): string | null {
  const token = readJson<StoredToken>(TOKEN_KEY);
  return token?.accessToken && token.expiresAt - MARGIN_MS > Date.now() ? token.accessToken : null;
}

/** Conta usada, para o Google renovar sem perguntar qual é. */
export function rememberAccount(email: string): void {
  localStorage.setItem(HINT_KEY, email);
}

export const accountKnown = () => localStorage.getItem(HINT_KEY) !== null;

/** Confere se o Google responde, antes de sair do app para lá (sem isso, a tela travaria num erro). */
export async function googleReachable(): Promise<boolean> {
  try {
    await fetch('https://accounts.google.com/generate_204', { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return true;
  } catch {
    return false;
  }
}

/** Se já houve login alguma vez (mesmo com o token vencido). */
export function hasLoggedInBefore(): boolean {
  return localStorage.getItem(TOKEN_KEY) !== null;
}

/** O Google recusou este token: deixa de usá-lo (se ainda for o atual). */
export function invalidateToken(accessToken: string): void {
  if (readJson<StoredToken>(TOKEN_KEY)?.accessToken !== accessToken) return;
  localStorage.setItem(TOKEN_KEY, JSON.stringify({ accessToken: '', expiresAt: 0 }));
}

export function logout(): void {
  for (const key of [TOKEN_KEY, HINT_KEY, RENEWAL_KEY, STATE_KEY]) localStorage.removeItem(key);
}
