/**
 * O gesto de voltar do iPad (dedo da borda para dentro) anda no histórico do navegador, e
 * atrás do app está a página de entrada do Google. Aqui ele volta só dentro do app: fecha a
 * janela aberta, sai do PDF ou da pasta e, na biblioteca, não faz nada.
 *
 * Uma entrada extra no histórico (a "trava") recebe o gesto, e o app volta para ela em
 * seguida. O Safari pula entradas criadas sem um toque da pessoa, então a trava nasce no
 * primeiro toque; antes dele, o toque na borda da tela é que não passa.
 */
import { useEffect, useRef } from 'react';

type Step = () => void;
const steps: Step[] = [];

/** Registra o que o gesto faz. Vale o último registrado. */
export function pushBackStep(fn: Step): () => void {
  steps.push(fn);
  return () => {
    const i = steps.lastIndexOf(fn);
    if (i >= 0) steps.splice(i, 1);
  };
}

/** Enquanto a tela estiver aberta (e active), o gesto de voltar chama fn. */
export function useBackStep(fn: Step, active = true) {
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  });
  useEffect(() => (active ? pushBackStep(() => latest.current()) : undefined), [active]);
}

/** Janelas e menus: o gesto de voltar e a tecla Esc fecham o que estiver por cima. */
export function useDismiss(fn: Step) {
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  });
  useEffect(() => {
    const step = () => latest.current();
    const off = pushBackStep(step);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || steps[steps.length - 1] !== step) return;
      e.stopImmediatePropagation();
      step();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      off();
      window.removeEventListener('keydown', onKey);
    };
  }, []);
}

const EDGE_PX = 30;
/** Duas travas: a do fim do toque nem sempre conta para o Safari; a do clique conta. */
const FIRM = 2;

export function startBackGesture(w: Window = window) {
  const { history, document: doc } = w;
  const at = (state: unknown) => (state as { trava?: number } | null)?.trava ?? 0;
  let top = at(history.state);

  const arm = (level: number) => {
    if (top >= level) return;
    top++;
    history.pushState({ trava: top }, '');
  };
  const onTouchEnd = () => arm(1);
  const onClick = () => {
    arm(1);
    arm(FIRM);
  };
  const onEdge = (e: TouchEvent) => {
    const x = e.touches[0]?.clientX ?? EDGE_PX;
    if (top === 0 && e.cancelable && (x < EDGE_PX || x > w.innerWidth - EDGE_PX)) e.preventDefault();
  };

  doc.addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('keydown', onClick, true);
  doc.addEventListener('touchstart', onEdge, { capture: true, passive: false });
  w.addEventListener('popstate', (e) => {
    const missing = top - at(e.state);
    if (missing <= 0) return; // o retorno à trava
    history.go(missing);
    steps[steps.length - 1]?.();
  });
  // Voltou do Google sem entrar: o que havia depois desta página não é mais do app.
  w.addEventListener('pageshow', (e) => {
    if (e.persisted) top = at(history.state);
  });
}
