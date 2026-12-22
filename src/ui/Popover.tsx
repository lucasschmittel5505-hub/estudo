/** Balão leve preso a um botão (menus e opções das ferramentas). Fecha ao tocar fora. */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { useBackStep } from '../backGesture';
import { Icon } from './Icon';

export type Anchor = { top: number; bottom: number; left: number; right: number };

export const anchorOf = (el: Element): Anchor => {
  const r = el.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
};

export function Popover({
  anchor,
  onClose,
  children,
  className = '',
  label,
  side,
}: {
  anchor: Anchor;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  label?: string;
  /** Abre ao lado (barra em pé), para onde houver mais espaço. */
  side?: boolean;
}) {
  useBackStep(onClose);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (side) {
      const right = vw - anchor.right > anchor.left;
      const x = right ? anchor.right + 12 : anchor.left - w - 12;
      const y = (anchor.top + anchor.bottom) / 2 - h / 2;
      setPos({ top: Math.max(10, Math.min(vh - h - 10, y)), left: Math.max(10, Math.min(vw - w - 10, x)) });
      return;
    }
    const center = (anchor.left + anchor.right) / 2;
    const left = Math.min(vw - w - 10, Math.max(10, center - w / 2));
    const below = anchor.bottom + 8;
    const top = below + h > vh - 10 && anchor.top - h - 8 > 10 ? anchor.top - h - 8 : Math.min(below, vh - h - 10);
    setPos({ top: Math.max(10, top), left });
  }, [anchor, side]);

  return createPortal(
    <div
      className="popover-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        className={`popover ${className}`}
        role="dialog"
        aria-label={label}
        style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden', top: 0, left: 0 }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

export type MenuItem = {
  label: string;
  icon?: string;
  onSelect: () => void;
  danger?: boolean;
  checked?: boolean;
  disabled?: boolean;
};

type MenuProps = { anchor: Anchor; items: (MenuItem | 'divider')[]; onClose: () => void; label?: string; /** Acima dos itens. */ children?: ReactNode };

export function Menu({ anchor, items, onClose, label, children }: MenuProps) {
  return (
    <Popover anchor={anchor} onClose={onClose} className="menu" label={label}>
      {children}
      {items.map((it, i) =>
        it === 'divider' ? (
          <div key={i} className="menu-divider" />
        ) : (
          <button
            key={i}
            className={it.danger ? 'menu-item danger' : 'menu-item'}
            disabled={it.disabled}
            onClick={() => {
              onClose();
              it.onSelect();
            }}
          >
            {it.icon && <Icon name={it.icon} size={18} />}
            <span>{it.label}</span>
            {it.checked && (
              <span className="menu-check">
                <Icon name="check" size={16} />
              </span>
            )}
          </button>
        ),
      )}
    </Popover>
  );
}
