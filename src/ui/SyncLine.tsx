/** Uma linha só com o estado da sincronização. O detalhe aparece ao tocar, quando há o que resolver. */
import { useState } from 'react';

import type { SyncState } from '../sync/contracts';
import type { PendingSave } from '../storage/localStore';
import { OUT_OF_SCOPE } from '../repo/scopeGuard';
import { Icon } from './Icon';
import { anchorOf, Popover, type Anchor } from './Popover';

type Props = { state: SyncState; failed: PendingSave[]; onSync: () => void; onConnect: () => void; onAddBack: (p: PendingSave) => void };

const pdfs = (n: number) => (n === 1 ? '1 PDF' : `${n} PDFs`);

function describe(s: SyncState, failed: number): { icon: string; text: string; tone: string } {
  if (!s.online) return { icon: 'cloud-off', text: s.pendingCount ? `Sem internet, ${pdfs(s.pendingCount)} para enviar` : 'Sem internet', tone: '' };
  if (!s.connected) return { icon: 'cloud', text: 'Conectar ao Google', tone: 'action' };
  if (s.busy) return { icon: 'cloud-up', text: 'Sincronizando', tone: '' };
  if (failed || s.problem) return { icon: 'alert', text: failed ? `${pdfs(failed)} não ${failed === 1 ? 'foi enviado' : 'foram enviados'}` : 'Não sincronizou', tone: 'warn' };
  if (s.pendingCount) return { icon: 'cloud-up', text: `${pdfs(s.pendingCount)} para enviar`, tone: '' };
  return { icon: 'check', text: 'Tudo sincronizado', tone: 'ok' };
}

export function SyncLine({ state, failed, onSync, onConnect, onAddBack }: Props) {
  const [detail, setDetail] = useState<Anchor | null>(null);
  const { icon, text, tone } = describe(state, failed.length);
  const trouble = tone === 'warn';

  return (
    <>
      <button
        className={`sync-line ${tone}`}
        onClick={(e) => {
          if (tone === 'action') onConnect();
          else if (trouble) setDetail(anchorOf(e.currentTarget));
          else onSync();
        }}
      >
        <Icon name={icon} size={18} />
        <span role="status">{text}</span>
      </button>
      {detail && (
        <Popover anchor={detail} onClose={() => setDetail(null)} className="note" label="Detalhe da sincronização">
          {failed.length > 0 ? (
            <ul className="trouble-list">
              {failed.map((p) => (
                <li key={p.fileId}>
                  <strong>{p.name.replace(/\.pdf$/i, '')}</strong>
                  <span>{p.lastError ?? 'O envio não terminou.'}</span>
                  {p.lastError === OUT_OF_SCOPE && (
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
            <p>{state.problem}</p>
          )}
          <p className="muted">As anotações estão guardadas neste aparelho.</p>
          <button
            className="button"
            onClick={() => {
              setDetail(null);
              onSync();
            }}
          >
            Tentar de novo
          </button>
        </Popover>
      )}
    </>
  );
}
