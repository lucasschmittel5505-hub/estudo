/**
 * Login com o Google por redirecionamento (fluxo de token para apps no navegador).
 *
 * Usa redirecionamento em vez de janela pop-up porque o app instalado na tela de
 * início do iPad lida mal com pop-ups. O token vale cerca de 1 hora; quando vence,
 * o app pede um novo login, e nada se perde porque tudo fica salvo no iPad antes.
 */
import { DRIVE_SCOPE, GOOGLE_CLIENT_ID } from '../config';

const TOKEN_KEY = 'estudo.token';
const STATE_KEY = 'estudo.oauthState';
const MARGIN_MS = 60_000;

type StoredToken = { accessToken: string; expiresAt: number };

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

/** Leva o usuário à tela de login do Google. */
export function startLogin(): void {
  const state = crypto.randomUUID();
  sessionStorage.setItem(STATE_KEY, state);
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: DRIVE_SCOPE,
    include_granted_scopes: 'true',
    state,
  });
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
}

/**
 * Lê a resposta do Google na volta do login (vem depois do "#" no endereço).
 * Retorna uma mensagem de erro, se houver.
 */
export function handleRedirect(): string | null {
  if (!location.hash.includes('access_token') && !location.hash.includes('error')) return null;
  const params = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search);

  const expected = sessionStorage.getItem(STATE_KEY);
  sessionStorage.removeItem(STATE_KEY);
  if (params.get('error')) return `O Google recusou o login (${params.get('error')}).`;
  if (!expected || params.get('state') !== expected) return 'Resposta de login inválida. Tente de novo.';

  const accessToken = params.get('access_token');
  const expiresIn = Number(params.get('expires_in') ?? '3600');
  if (!accessToken) return 'O Google não devolveu o acesso. Tente de novo.';
  const token: StoredToken = { accessToken, expiresAt: Date.now() + expiresIn * 1000 };
  localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
  return null;
}

/** Token válido, ou null se for preciso entrar de novo. */
export function getAccessToken(): string | null {
  const raw = localStorage.getItem(TOKEN_KEY);
  if (!raw) return null;
  try {
    const token = JSON.parse(raw) as StoredToken;
    return token.expiresAt - MARGIN_MS > Date.now() ? token.accessToken : null;
  } catch {
    return null;
  }
}

/** Se já houve login alguma vez (mesmo com o token vencido). */
export function hasLoggedInBefore(): boolean {
  return localStorage.getItem(TOKEN_KEY) !== null;
}

export function invalidateToken(): void {
  const raw = localStorage.getItem(TOKEN_KEY);
  if (!raw) return;
  localStorage.setItem(TOKEN_KEY, JSON.stringify({ accessToken: '', expiresAt: 0 }));
}

export function logout(): void {
  localStorage.removeItem(TOKEN_KEY);
}
