/**
 * Rodinha da sincronização, no canto inferior direito da biblioteca e do leitor.
 * Verde só com tudo confirmado no Drive. A cor vem sempre com uma forma no centro
 * (visto, número, exclamação) e com o mesmo estado escrito no rótulo.
 */
import { useEffect, useRef, useState } from 'react';

import type { DocumentStore } from '../annotations/documentStore';
import { OUT_OF_SCOPE } from '../repo/scopeGuard';
import type { PendingSave } from '../storage/localStore';
import type { SyncStatus } from '../sync/contracts';
import type { SaveStatus } from '../sync/documentSession';
import { anchorOf, Popover, type Anchor } from './Popover';
import { describeSync } from './syncLook';
import { useHold } from './useHold';
import { DEVICE, useSyncState } from './useSync';

type Props = {
  sync: SyncStatus;
  /** Envios que falharam (biblioteca). */
  failed?: PendingSave[];
  onAddBack?: (p: PendingSave) => void;
  /** Estado do PDF aberto (leitor). */
  save?: SaveStatus;
  ink?: DocumentStore;
};

const TIP_MS = 3500;
/** Folga até o leitor gravar o traço e avisar que há o que enviar. */
const FRESH_MS = 2000;

/** Acabou de anotar, e o leitor ainda não gravou. */
function useFresh(ink: DocumentStore | undefined, save: SaveStatus | undefined) {
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (!ink) return;
    let timer = 0;
    let seen = ink.revision;
    const off = ink.subscribe(() => {
      if (ink.revision === seen) return;
      seen = ink.revision;
      // Abrir ou atualizar o PDF também mexe na lista, mas não há nada do usuário para desfazer.
      if (!ink.canUndo() && !ink.canRedo()) return;
      setFresh(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setFresh(false), FRESH_MS);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [ink]);
  useEffect(() => setFresh(false), [save]);
  return fresh;
}

export function SyncButton({ sync, failed = [], onAddBack, save, ink }: Props) {
  const state = useSyncState(sync);
  const fresh = useFresh(ink, save);
  const { tone, text, count } = describeSync(state, failed.length, save, fresh);
  const [tip, setTip] = useState(false);
  const [detail, setDetail] = useState<Anchor | null>(null);
  const timer = useRef(0);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const showTip = () => {
    setTip(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setTip(false), TIP_MS);
  };
  const hold = useHold((el) => (tone === 'error' ? setDetail(anchorOf(el)) : showTip()));

  return (
    <div className="sync-corner">
      <span className={tip ? 'sync-tip on' : 'sync-tip'} role="status">
        {tip && text}
      </span>
      <button
        className={`sync-button ${tone}`}
        aria-label={`${text.replace(/\.$/, '')}${tone === 'connect' ? '' : tone === 'error' ? '. Ver o que houve' : '. Sincronizar agora'}`}
        {...hold}
        onClick={(e) => {
          if (tone === 'error') return setDetail(anchorOf(e.currentTarget));
          showTip();
          void (tone === 'connect' ? sync.connect() : sync.syncNow());
        }}
      >
        <svg width="30" height="30" viewBox="0 0 30 30" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <g className="sync-ring">
            <path d="M25.6 13.2A10.8 10.8 0 006 9.1M6 4.4v4.8h4.8M4.4 16.8A10.8 10.8 0 0024 20.9M24 25.6v-4.8h-4.8" />
          </g>
          {tone === 'ok' && <path d="M11.2 15.3l2.7 2.6 5-5.4" />}
          {(tone === 'error' || tone === 'connect') && <path d="M15 11v4.6M15 19h.01" strokeWidth="2.4" />}
          {tone === 'wait' && !count && <path d="M12 15h6" />}
        </svg>
        {tone === 'wait' && count && <span className="sync-count">{count > 9 ? '9+' : count}</span>}
      </button>

      {detail && (
        <Popover anchor={detail} onClose={() => setDetail(null)} className="note" label="Detalhe da sincronização">
          {failed.length > 0 ? (
            <ul className="trouble-list">
              {failed.map((p) => (
                <li key={p.fileId}>
                  <strong>{p.name.replace(/\.pdf$/i, '')}</strong>
                  <span>{p.lastError ?? 'O envio não terminou.'}</span>
                  {p.lastError === OUT_OF_SCOPE && onAddBack && (
                    <button
                      className="text-button"
                      onClick={() => {
                        setDetail(null);
                        onAddBack(p);
                      }}
                    >
                      Adicionar a pasta de novo
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p>{text}</p>
          )}
          {!/gravar neste aparelho/.test(text) && <p className="muted">As anotações estão guardadas neste {DEVICE}.</p>}
          <button
            className="button"
            onClick={() => {
              setDetail(null);
              void sync.syncNow();
            }}
          >
            Tentar de novo
          </button>
        </Popover>
      )}
    </div>
  );
}
