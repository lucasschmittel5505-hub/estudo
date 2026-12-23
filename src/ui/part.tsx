/**
 * Um pedaço do programa que só carrega quando é usado. Diferente do `lazy` do React, que
 * segura a tela de espera por pelo menos 300 ms: o que já está carregado aparece na hora.
 */
import { useEffect, useState, type ComponentType, type ReactNode } from 'react';

export function part<P extends object>(load: () => Promise<ComponentType<P>>, waiting: ReactNode = null) {
  let ready: ComponentType<P> | null = null;
  let loading: Promise<ComponentType<P>> | null = null;
  /** Falhou (sem internet, versão trocada): a próxima vez tenta de novo. */
  const get = () =>
    (loading ??= load().then(
      (c) => (ready = c),
      (err) => {
        loading = null;
        throw err;
      },
    ));

  function Part(props: P) {
    const [Loaded, setLoaded] = useState(() => ready);
    const [failed, setFailed] = useState<{ err: unknown } | null>(null);
    useEffect(() => {
      if (Loaded) return;
      let alive = true;
      get().then(
        (c) => alive && setLoaded(() => c),
        (err: unknown) => alive && setFailed({ err }),
      );
      return () => {
        alive = false;
      };
    }, [Loaded]);
    if (failed) throw failed.err;
    return Loaded ? <Loaded {...props} /> : waiting;
  }
  return Object.assign(Part, { load: get });
}
