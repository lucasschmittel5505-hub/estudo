/**
 * Lembra onde o usuário estava quando o app recarrega: na ida ao Google, na troca de
 * versão, ou porque o iPad encerrou o app em segundo plano para liberar memória.
 */
/** O modo de demonstração não se mistura com o app de verdade. */
const KEY = new URLSearchParams(globalThis.location?.search ?? '').has('demo') ? 'estudo.retorno.demo' : 'estudo.retorno';
/** Depois disto, é outro dia de estudo: abre na biblioteca. */
export const VALID_MS = 12 * 3_600_000;

let here: unknown = null;

/** O app informa onde está, a cada mudança de tela. */
export function noteWhere(where: unknown): void {
  here = where;
}

/** Chamado ao sair do app e logo antes de recarregar ou ir ao Google. */
export function markLeaving(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ here, at: Date.now() }));
  } catch {
    /* sem espaço: só volta para a biblioteca */
  }
}

/**
 * Onde estava, se o app saiu há pouco. Vale uma vez só: um PDF que derrubasse o app ao
 * abrir não seria aberto de novo sozinho.
 */
export function takeWhere<T>(): T | null {
  try {
    const raw = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
    const saved = JSON.parse(raw ?? 'null') as { here: T; at: number } | null;
    return saved && Date.now() - saved.at < VALID_MS ? saved.here : null;
  } catch {
    return null;
  }
}

/** Guarda o lugar sempre que o app sai da frente: dali em diante o iPad pode encerrá-lo sem avisar. */
export function rememberOnHide(): () => void {
  const onHide = () => {
    if (document.visibilityState === 'hidden') markLeaving();
  };
  document.addEventListener('visibilitychange', onHide);
  return () => document.removeEventListener('visibilitychange', onHide);
}
