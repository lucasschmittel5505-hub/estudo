/** Páginas marcadas de um PDF: ficam neste aparelho. */
import { useCallback, useEffect, useState } from 'react';

import type { LocalStore } from '../storage/localStore';

const NONE: number[] = [];

export function usePageMarks(store: LocalStore, fileId: string) {
  const [marks, setMarks] = useState<{ id: string; pages: number[] }>({ id: fileId, pages: NONE });
  useEffect(() => {
    let alive = true;
    void store.getPageMarks(fileId).then((pages) => alive && setMarks({ id: fileId, pages }), () => undefined);
    return () => {
      alive = false;
    };
  }, [store, fileId]);
  const toggle = useCallback((page: number) => void store.togglePageMark(fileId, page).then((pages) => setMarks({ id: fileId, pages })), [store, fileId]);
  return { marked: marks.id === fileId ? marks.pages : NONE, toggle };
}
