/**
 * Janela no meio da tela (no iPhone, sobe de baixo). A cor do topo do iPad não depende
 * das telas nem das janelas: vem do #topo, fixo no index.html, em que nada deve mexer.
 */
import type { ReactNode } from 'react';

import { useBackStep } from '../backGesture';

type Props = {
  title: string;
  onClose: () => void;
  /** À esquerda do título. */
  left?: ReactNode;
  /** À direita do título. */
  right?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
};

export function Sheet({ title, onClose, left, right, footer, children }: Props) {
  useBackStep(onClose);
  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-bar">
          <div className="sheet-side">{left}</div>
          <h2 className="sheet-title">{title}</h2>
          <div className="sheet-side end">{right}</div>
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-footer">{footer}</div>}
      </div>
    </div>
  );
}
