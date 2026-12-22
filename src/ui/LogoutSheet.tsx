/** Confirmação antes de sair da conta. Sair só tira o acesso ao Google: PDFs e envios pendentes ficam no aparelho. */
import type { SyncStatus } from '../sync/contracts';
import { Sheet } from './Sheet';
import { DEVICE, useSyncState } from './useSync';

type Props = { sync: SyncStatus; onConfirm: () => void; onClose: () => void };

export function LogoutSheet({ sync, onConfirm, onClose }: Props) {
  const { pendingCount: n } = useSyncState(sync);
  return (
    <Sheet
      title="Sair da conta?"
      onClose={onClose}
      footer={
        <>
          <button className="button" onClick={onClose}>
            Cancelar
          </button>
          <button className="button danger" onClick={onConfirm}>
            Sair
          </button>
        </>
      }
    >
      <div className="sheet-text">
        {n > 0 && (
          <p>
            <strong>{n === 1 ? '1 PDF tem anotações que ainda não foram enviadas.' : `${n} PDFs têm anotações que ainda não foram enviadas.`}</strong>{' '}
            Elas ficam guardadas neste {DEVICE} e vão para o Drive quando você entrar de novo com a mesma conta.
          </p>
        )}
        <p>{n > 0 ? 'Até lá, não apague o app.' : `O que está guardado neste ${DEVICE} continua aqui. Para voltar a usar o app, entre de novo.`}</p>
      </div>
    </Sheet>
  );
}
