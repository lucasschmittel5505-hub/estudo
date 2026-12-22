/** Barras do leitor: topo (voltar, nome, ferramentas, estado) e rodapé (página e zoom). */
import { memo, useCallback, useState, useSyncExternalStore } from 'react';

import type { DocumentStore } from '../annotations/documentStore';
import type { Settings } from '../settings/settings';
import { Icon } from '../ui/Icon';
import { anchorOf, Popover, type Anchor } from '../ui/Popover';
import { DEVICE } from '../ui/useSync';
import { Toolbar } from './Toolbar';
import type { SaveStatus } from './useDocumentSession';

type TopProps = {
  title: string;
  narrow: boolean;
  settings: Settings;
  ink: DocumentStore | undefined;
  status: SaveStatus;
  onBack: () => void;
  onMenu: (a: Anchor) => void;
  /** Entrar no Google, quando o envio depende disso. */
  onConnect?: () => void;
};

export function ReaderTopBar({ title, narrow, settings, ink, status, onBack, onMenu, onConnect }: TopProps) {
  return (
    <>
      {/* Fica quando a barra sai, em tela cheia (ver TopStrip em ui/Sheet). */}
      <div className="reader-strip" aria-hidden="true" />
      <header className="editor-bar">
        <div className="editor-left">
          <button className="icon-button" onClick={onBack} aria-label="Voltar para a biblioteca">
            <Icon name="chevron-left" size={24} />
          </button>
          <span className="editor-title">{title}</span>
        </div>

        <Toolbar settings={settings} narrow={narrow} />

        <div className="editor-right">
          <StatusBadge status={status} onConnect={onConnect} />
          <History ink={ink} />
          <button className="icon-button" onClick={(e) => onMenu(anchorOf(e.currentTarget))} aria-label="Mais opções">
            <Icon name="dots" size={22} />
          </button>
        </div>
      </header>
    </>
  );
}

const never = () => () => undefined;

/** Só estes dois botões acompanham as anotações, e só quando mudam de ligado para desligado. */
const History = memo(function History({ ink }: { ink: DocumentStore | undefined }) {
  const subscribe = useCallback((fn: () => void) => ink?.subscribe(fn) ?? never(), [ink]);
  const canUndo = useSyncExternalStore(subscribe, () => !!ink?.canUndo());
  const canRedo = useSyncExternalStore(subscribe, () => !!ink?.canRedo());
  return (
    <>
      <button className="icon-button" onClick={() => ink?.undo()} disabled={!canUndo} aria-label="Desfazer">
        <Icon name="undo" size={22} />
      </button>
      <button className="icon-button" onClick={() => ink?.redo()} disabled={!canRedo} aria-label="Refazer">
        <Icon name="redo" size={22} />
      </button>
    </>
  );
});

type Badge = { label: string; icon: string; tone: string; detail: string; connect?: boolean };

const offlineBadge: Badge = {
  label: `Sem internet, salvo no ${DEVICE}`,
  icon: 'cloud-off',
  tone: '',
  detail: 'Vai para o Drive quando a internet voltar.',
};

function describe(status: SaveStatus): Badge | null {
  switch (status.kind) {
    case 'idle':
      return null;
    case 'local':
      if (!navigator.onLine) return offlineBadge;
      return { label: `Salvo no ${DEVICE}`, icon: 'on-device', tone: '', detail: 'Vai para o Drive assim que você parar de anotar.' };
    case 'sending':
      return { label: 'Enviando', icon: 'cloud-up', tone: '', detail: 'Suas anotações estão indo para o Drive.' };
    case 'sent':
      return { label: 'No Drive', icon: 'check', tone: 'ok', detail: 'O Drive confirmou que recebeu suas anotações.' };
    case 'conflict':
      return {
        label: 'Cópia criada',
        icon: 'alert',
        tone: 'warn',
        detail: `Este PDF mudou no Drive e não deu para juntar as versões. Suas anotações foram para “${status.name}”.`,
      };
    case 'error':
      if (status.needsLogin) return { label: 'Entrar para enviar', icon: 'cloud', tone: 'action', detail: status.message, connect: true };
      if (!navigator.onLine) return offlineBadge;
      return { label: 'Não enviou', icon: 'alert', tone: 'warn', detail: `${status.message} Suas anotações estão salvas no ${DEVICE}.` };
    default:
      return null;
  }
}

/** Selo do salvamento: ícone e poucas palavras; a explicação aparece ao tocar. */
const StatusBadge = memo(function StatusBadge({ status, onConnect }: { status: SaveStatus; onConnect?: () => void }) {
  const [detail, setDetail] = useState<Anchor | null>(null);
  const badge = describe(status);
  if (!badge) return null;
  return (
    <>
      <button
        className={`status ${badge.tone}`}
        onClick={(e) => (badge.connect && onConnect ? onConnect() : setDetail(anchorOf(e.currentTarget)))}
        aria-label={badge.label}
      >
        <Icon name={badge.icon} size={18} />
        <span className="status-text" role="status">
          {badge.label}
        </span>
      </button>
      {detail && (
        <Popover anchor={detail} onClose={() => setDetail(null)} className="note" label={badge.label}>
          <strong>{badge.label}</strong>
          <p>{badge.detail}</p>
        </Popover>
      )}
    </>
  );
});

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
