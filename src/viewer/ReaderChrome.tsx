/** Partes fixas do leitor: faixa do topo (voltar, abas, menu), barra de ferramentas, sincronização e rodapé. */
import { useState, type ReactNode, type Ref } from 'react';

import type { DocumentStore } from '../annotations/documentStore';
import type { Settings } from '../settings/settings';
import type { SyncStatus } from '../sync/contracts';
import { Icon } from '../ui/Icon';
import { anchorOf, type Anchor } from '../ui/Popover';
import { SyncButton } from '../ui/SyncButton';
import { Toolbar } from './Toolbar';
import type { SaveStatus } from './useDocumentSession';

type TopProps = {
  /** Nome do PDF ou abas, e o botão de abrir outro. */
  children: ReactNode;
  narrow: boolean;
  settings: Settings;
  ink: DocumentStore | undefined;
  status: SaveStatus;
  /** PDF protegido: a mensagem do leitor já explica, não é falha de sincronização. */
  readOnly: boolean;
  sync: SyncStatus;
  onBack: () => void;
  onHome: () => void;
  onMenu: (a: Anchor) => void;
  /** A página à vista está marcada. */
  marked: boolean;
  onMark: () => void;
  onShare: () => void;
};

export function ReaderTopBar({ children, narrow, settings, ink, status, readOnly, sync, onBack, onHome, onMenu, marked, onMark, onShare }: TopProps) {
  return (
    <>
      <header className="editor-bar">
        <button className="icon-button" onClick={onBack} aria-label="Voltar para a biblioteca">
          <Icon name="chevron-left" size={24} />
        </button>
        {!narrow && (
          <button className="icon-button" onClick={onHome} aria-label="Início">
            <Icon name="home" size={21} />
          </button>
        )}
        {children}
        {!narrow && (
          <>
            <button className={marked ? 'icon-button page-mark on' : 'icon-button page-mark'} onClick={onMark} disabled={!ink} aria-label="Marcar esta página" aria-pressed={marked}>
              <Icon name="bookmark" size={21} fill={marked} />
            </button>
            <button className="icon-button" onClick={onShare} disabled={!ink} aria-label="Compartilhar">
              <Icon name="share" size={21} />
            </button>
          </>
        )}
        <button className="icon-button" onClick={(e) => onMenu(anchorOf(e.currentTarget))} aria-label="Mais opções">
          <Icon name="dots" size={22} />
        </button>
      </header>
      <Toolbar settings={settings} ink={ink} narrow={narrow} />
      <SyncButton sync={sync} save={readOnly ? undefined : status} ink={ink} />
    </>
  );
}

type FooterProps = {
  /** O leitor acende o rodapé ao rolar; parado, ele some e libera o texto. */
  ref: Ref<HTMLDivElement>;
  currentPage: number;
  pageCount: number;
  zoom: number;
  zoomBy: (factor: number) => void;
  onGoto: () => void;
};

export function ReaderFooter({ ref, currentPage, pageCount, zoom, zoomBy, onGoto }: FooterProps) {
  return (
    <div ref={ref} className="desk-footer">
      <button onClick={onGoto} aria-label={`Página ${currentPage + 1} de ${pageCount}. Ir para outra página`}>
        {currentPage + 1} de {pageCount}
      </button>
      <span className="footer-line" aria-hidden="true" />
      <button onClick={() => zoomBy(1 / 1.25)} aria-label="Diminuir zoom">
        <Icon name="minus" size={16} />
      </button>
      <button className="zoom-value" onClick={() => zoomBy(1 / zoom)} aria-label="Ajustar à largura">
        {Math.round(zoom * 100)}%
      </button>
      <button onClick={() => zoomBy(1.25)} aria-label="Aumentar zoom">
        <Icon name="plus" size={16} />
      </button>
    </div>
  );
}

type GoToProps = { count: number; current: number; onGo: (index: number) => void; onCancel: () => void };

export function GoToPage({ count, current, onGo, onCancel }: GoToProps) {
  const [value, setValue] = useState(String(current + 1));
  return (
    <form
      className="goto"
      onSubmit={(e) => {
        e.preventDefault();
        const n = parseFloat(value);
        // Campo vazio: não vai a lugar nenhum.
        if (Number.isFinite(n)) onGo(Math.round(n) - 1);
      }}
    >
      <label>
        Página
        <input type="number" inputMode="numeric" min={1} max={count} value={value} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setValue(e.target.value)} />
      </label>
      <span className="muted">de {count}</span>
      <button type="submit" className="button primary">
        Ir
      </button>
      <button type="button" className="icon-button" onClick={onCancel} aria-label="Fechar">
        <Icon name="close" size={18} />
      </button>
    </form>
  );
}
