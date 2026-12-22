/**
 * Menu aberto não segura a caneta. O fundo do menu deixa os toques passarem (viewer.css);
 * aqui, tocar fora fecha o menu, e na página a caneta já escreve com esse mesmo toque.
 */
import { useEffect } from 'react';

import { activity } from './activity';

export function useMenuPassThrough() {
  useEffect(() => {
    let release: (() => void) | null = null;
    const onDown = (e: PointerEvent) => {
      release?.();
      const backdrop = e.isTrusted && document.querySelector('.popover-backdrop');
      const target = e.target as Element;
      if (!backdrop || target.closest?.('.popover')) return;
      backdrop.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      // O dedo que fecha o menu não muda mais nada (nem tela cheia, nem o botão embaixo).
      activity.noteDismiss();
      if (target.closest?.('.page-touch')) return;
      const swallow = (c: MouseEvent) => {
        c.stopPropagation();
        c.preventDefault();
        release?.();
      };
      window.addEventListener('click', swallow, true);
      release = () => {
        window.removeEventListener('click', swallow, true);
        release = null;
      };
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      release?.();
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, []);
}
