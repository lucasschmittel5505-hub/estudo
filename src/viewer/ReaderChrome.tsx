/** Barras do leitor: topo (voltar, nome, ferramentas, estado) e rodapé (página e zoom). */
import { useEffect, useState } from 'react';

import type { DocumentStore } from '../annotations/documentStore';
import type { Settings } from '../settings/settings';
import { Icon } from '../ui/Icon';
import { anchorOf, type Anchor } from '../ui/Popover';
import { Toolbar } from './Toolbar';
import type { SaveStatus } from './useDocumentSession';

type TopProps = {
  title: string;
  path: string[];
  narrow: boolean;
  ready: boolean;
  settings: Settings;
  ink: DocumentStore | undefined;
  status: SaveStatus;
  thumbsOpen: boolean;
  onThumbs: () => void;
  onBack: () => void;
  onMenu: (a: Anchor) => void;
};

export function ReaderTopBar({ title, path, narrow, ready, settings, ink, status, thumbsOpen, onThumbs, onBack, onMenu }: TopProps) {
  // Só esta barra se atualiza a cada traço (botões de desfazer e refazer).
  const [, refresh] = useState(0);
  useEffect(() => ink?.subscribe(() => refresh((n) => n + 1)), [ink]);
  return (
    <>
      <header className="editor-bar">
        <div className="editor-left">
          <button className="icon-button" onClick={onBack} aria-label="Voltar para a biblioteca">
            <Icon name="chevron-left" size={24} />
          </button>
          <button
            className={thumbsOpen ? 'icon-button on' : 'icon-button'}
            onClick={onThumbs}
            aria-pressed={thumbsOpen}
            aria-label="Painel de páginas"
            title="Painel de páginas"
            disabled={!ready}
          >
            <Icon name="panel" size={20} />
          </button>
          <div className="editor-name">
            <span className="editor-title" title={title}>
              {title}
            </span>
            {path.length > 0 && <span className="editor-path">{path.join(' / ')}</span>}
          </div>
        </div>

        {!narrow && <Toolbar settings={settings} />}

        <div className="editor-right">
          <button className="icon-button" onClick={() => ink?.undo()} disabled={!ink?.canUndo()} aria-label="Desfazer" title="Desfazer">
            <Icon name="undo" size={20} />
          </button>
          <button className="icon-button" onClick={() => ink?.redo()} disabled={!ink?.canRedo()} aria-label="Refazer" title="Refazer">
            <Icon name="redo" size={20} />
          </button>
          <StatusBadge status={status} />
          <button className="icon-button" onClick={(e) => onMenu(anchorOf(e.currentTarget))} aria-label="Mais opções">
            <Icon name="dots" size={20} />
          </button>
        </div>
      </header>

      {narrow && (
        <div className="editor-tools">
          <Toolbar settings={settings} />
        </div>
      )}
    </>
  );
}

type FooterProps = {
  currentPage: number;
  pageCount: number;
  zoom: number;
  zoomBy: (factor: number) => void;
  onGoto: () => void;
};

export function ReaderFooter({ currentPage, pageCount, zoom, zoomBy, onGoto }: FooterProps) {
  return (
    <div className="desk-footer">
      <button className="page-indicator" onClick={() => onGoto()} aria-label="Ir para a página">
        {currentPage + 1} de {pageCount}
      </button>
      <div className="zoom-pill" role="group" aria-label="Zoom">
        <button onClick={() => zoomBy(1 / 1.25)} aria-label="Diminuir zoom">
          <Icon name="minus" size={15} />
        </button>
        <button className="zoom-value" onClick={() => zoomBy(1 / zoom)} aria-label="Ajustar à largura">
          {Math.round(zoom * 100)}%
        </button>
        <button onClick={() => zoomBy(1.25)} aria-label="Aumentar zoom">
          <Icon name="plus" size={15} />
        </button>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: SaveStatus }) {
  const [label, icon, cls, title]: [string, string, string, string?] = (() => {
    switch (status.kind) {
      case 'idle':
        return ['Salvo', 'check', 'ok'];
      case 'local':
        return ['Salvo aqui', 'check', '', 'Salvo neste aparelho. Vai para o Drive em instantes.'];
      case 'sending':
        return ['Enviando…', 'cloud-up', ''];
      case 'sent':
        return ['Salvo no Drive', 'check', 'ok'];
      case 'conflict':
        return ['Conflito: cópia criada', 'alert', 'warn', `O PDF mudou no Drive. Suas anotações foram para “${status.name}”.`];
      case 'error':
        if (status.needsLogin) return ['Entrar para enviar', 'alert', 'error', status.message];
        return [navigator.onLine ? 'Envio pendente' : 'Aguardando internet', 'cloud', 'warn', status.message];
    }
  })();
  return (
    <span className={`status ${cls}`} title={title} role="status">
      <Icon name={icon} size={15} />
      <span className="status-text">{label}</span>
    </span>
  );
}
export function GoToPage({
  count,
  current,
  onGo,
  onCancel,
}: {
  count: number;
  current: number;
  onGo: (index: number) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(String(current + 1));
  return (
    <form
      className="goto"
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(value);
        if (Number.isFinite(n)) onGo(Math.round(n) - 1);
      }}
    >
      <label>
        Ir para a página
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={count}
          value={value}
          autoFocus
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <span className="muted">de {count}</span>
      <button type="submit" className="text-button strong">
        Ir
      </button>
      <button type="button" className="text-button" onClick={onCancel}>
        Cancelar
      </button>
    </form>
  );
}
