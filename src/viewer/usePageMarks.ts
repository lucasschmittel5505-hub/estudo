/** Páginas marcadas de um PDF: ficam neste aparelho. */
import { useCallback, useEffect, useState } from 'react';

import type { LocalStore } from '../storage/localStore';

const NONE: number[] = [];
/** As marcas já lidas nesta sessão do app: ao voltar a uma aba, a fita está lá no primeiro quadro. */
const known = new Map<string, number[]>();

export function usePageMarks(store: LocalStore, fileId: string) {
  const [marks, setMarks] = useState<{ id: string; pages: number[] }>({ id: fileId, pages: known.get(fileId) ?? NONE });
  const show = (id: string, pages: number[]) => {
    known.set(id, pages);
    setMarks({ id, pages });
  };
  useEffect(() => {
    let alive = true;
    void store.getPageMarks(fileId).then((pages) => alive && show(fileId, pages), () => undefined);
    return () => {
      alive = false;
    };
  }, [store, fileId]);
  const toggle = useCallback((page: number) => void store.togglePageMark(fileId, page).then((pages) => show(fileId, pages)), [store, fileId]);
  return { marked: marks.id === fileId ? marks.pages : NONE, toggle };
}
