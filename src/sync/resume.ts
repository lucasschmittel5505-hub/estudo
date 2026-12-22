/** Lembra onde o usuário estava quando o app precisa recarregar (Google, versão nova). */
const KEY = 'estudo.retorno';
const VALID_MS = 10 * 60_000;

let here: unknown = null;

/** O app informa onde está, a cada mudança de tela. */
export function noteWhere(where: unknown): void {
  here = where;
}

/** Chamado logo antes de recarregar ou sair para o Google. */
export function markLeaving(): void {
  localStorage.setItem(KEY, JSON.stringify({ here, at: Date.now() }));
}

/** Onde estava, se o app acabou de sair para voltar. Vale uma vez só. */
export function takeWhere<T>(): T | null {
  const raw = localStorage.getItem(KEY);
  localStorage.removeItem(KEY);
  try {
    const saved = JSON.parse(raw ?? 'null') as { here: T; at: number } | null;
    return saved && Date.now() - saved.at < VALID_MS ? saved.here : null;
  } catch {
    return null;
  }
}
