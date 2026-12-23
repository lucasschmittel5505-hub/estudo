/**
 * O conteúdo das pastas já vistas nesta sessão, num lugar só: a barra lateral, o início e a
 * pasta aberta mostram sempre a mesma lista, e voltar a uma pasta é instantâneo.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';

import type { LibraryEntry, LibraryRepository } from '../repo/libraryRepository';

const lists = new Map<string, LibraryEntry[]>();
/** Quando cada pasta foi relida do Drive. */
const asked = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;
const ASK_AGAIN_MS = 60_000;

function publish(id: string, list: LibraryEntry[]) {
  const old = lists.get(id);
  if (old && JSON.stringify(old) === JSON.stringify(list)) return;
  lists.set(id, list);
  version++;
  listeners.forEach((fn) => fn());
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** Redesenha quando qualquer lista muda. */
export const useListsVersion = () => useSyncExternalStore(subscribe, () => version);
export const listOf = (id: string) => lists.get(id) ?? null;
export const useList = (id: string) => useSyncExternalStore(subscribe, () => lists.get(id) ?? null);

/** O que está guardado no aparelho (nada é pedido ao Drive). */
export async function loadCached(repo: LibraryRepository, id: string): Promise<void> {
  const before = lists.get(id);
  const list = await repo.listCached(id).catch(() => null);
  // Uma resposta do Drive pode ter chegado no meio: ela é mais nova.
  if (list && lists.get(id) === before) publish(id, list);
}

export async function refreshList(repo: LibraryRepository, id: string): Promise<void> {
  asked.set(id, Date.now());
  try {
    publish(id, await repo.list(id));
  } catch (err) {
    asked.delete(id);
    throw err;
  }
}

/**
 * Conhece o que há dentro das pastas à vista, para a contagem e a busca. Usa o que está
 * guardado; só a pasta nunca vista é perguntada ao Drive, três por vez. Devolve como parar.
 */
export function fillLists(repo: LibraryRepository, ids: string[], live: boolean): () => void {
  let alive = true;
  void (async () => {
    await Promise.all(ids.filter((id) => !lists.has(id)).map((id) => loadCached(repo, id)));
    if (!live) return;
    const missing = ids.filter((id) => !lists.has(id));
    const ask = async () => {
      for (let id = missing.shift(); alive && id; id = missing.shift()) await refreshList(repo, id).catch(() => (alive = false));
    };
    await Promise.all([ask(), ask(), ask()]);
  })();
  return () => {
    alive = false;
  };
}

type Options = {
  /** Dá para perguntar ao Drive agora. */
  live: boolean;
  /** Muda quando vale reler o que está guardado. */
  tick: unknown;
  /** Muda para perguntar ao Drive de novo; sem isso, no máximo uma vez por minuto. */
  ask?: unknown;
};

/** Mantém uma pasta em dia: primeiro o guardado, depois o Drive. */
export function useFolder(repo: LibraryRepository, id: string, { live, tick, ask }: Options) {
  const list = useList(id);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    void loadCached(repo, id);
  }, [repo, id, tick]);
  useEffect(() => {
    if (ask === undefined && (!live || Date.now() - (asked.get(id) ?? 0) < ASK_AGAIN_MS)) return;
    let alive = true;
    refreshList(repo, id).then(
      () => alive && setError(null),
      (e: Error) => alive && setError(e),
    );
    return () => {
      alive = false;
    };
  }, [repo, id, live, ask]);
  return { list, error };
}
