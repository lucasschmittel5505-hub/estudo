/**
 * Janela no meio da tela (no iPhone, sobe de baixo).
 *
 * TopStrip: faixa fixa e opaca no topo de toda tela. Sem ela, o iPadOS desenha um
 * desfoque por cima dos primeiros ~80 px do app; com ela, ele só copia a cor da faixa.
 */
import type { ReactNode } from 'react';

export function TopStrip({ dim }: { dim?: boolean }) {
  return <div className={dim ? 'top-strip dim' : 'top-strip'} aria-hidden="true" />;
}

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
  return (
    <>
      <TopStrip dim />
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
    </>
  );
}
