/** Ajustes do app: caneta, uso sem internet, conta e versão. */
import { useState } from 'react';

import type { OfflineLibrary } from '../sync/contracts';
import { Sheet } from '../ui/Sheet';
import { DEVICE, formatBytes, useOffline } from '../ui/useSync';
import { versionLabel } from './version';
import { updateSettings, useSettings, type Settings } from './settings';

type Props = {
  onClose: () => void;
  onLogout?: () => void;
  /** PDFs guardados no aparelho, para mostrar e liberar o espaço usado. */
  offline?: OfflineLibrary;
};

export function SettingsSheet({ onClose, onLogout, offline }: Props) {
  const [tests, setTests] = useState(0);
  const { showStats } = useSettings();
  return (
    <Sheet
      title="Ajustes"
      onClose={onClose}
      right={
        <button className="text-button" onClick={onClose}>
          Pronto
        </button>
      }
    >
      <h3 className="set-head">Caneta e gestos</h3>
      <Switch name="holdToStraighten" label="Segurar endireita o traço" note="Pare a caneta no fim do traço, sem levantar." />
      <Switch name="scribbleErase" label="Rabiscar por cima apaga" note="Vale para traços e grifos." />
      <Switch name="fingerDraws" label="Desenhar com o dedo" note="Desligado, só o Apple Pencil escreve e o dedo rola a página." />
      <Switch name="twoFingerUndo" label="Tocar com dois dedos desfaz" />
      <Switch name="threeFingerRedo" label="Tocar com três dedos refaz" />

      {offline && <OfflineSpace offline={offline} />}

      {onLogout && (
        <>
          <h3 className="set-head">Conta</h3>
          <div className="set-row">
            <span>
              Google Drive
              <small>Sair não apaga nada: o que falta enviar continua guardado no {DEVICE}.</small>
            </span>
            <button className="button danger" onClick={onLogout}>
              Sair da conta
            </button>
          </div>
        </>
      )}

      <h3 className="set-head">Sobre</h3>
      {(tests >= 5 || showStats) && <Switch name="showStats" label="Mostrar fluidez" note="Mostra sobre o PDF a velocidade da tela e da caneta." />}
      {/* Cinco toques na versão mostram o medidor, que só serve para investigar lentidão. */}
      <div className="set-row" onClick={() => setTests((n) => n + 1)}>
        <span>
          Acanto
          <small>{versionLabel(__APP_VERSION__)}</small>
        </span>
      </div>
    </Sheet>
  );
}

function OfflineSpace({ offline }: { offline: OfflineLibrary }) {
  const { bytes } = useOffline({ offline });
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const free = async () => {
    setState('busy');
    await offline.clearUnpinned();
    setState('done');
  };
  return (
    <>
      <h3 className="set-head">Sem internet</h3>
      <div className="set-row">
        <span>
          {formatBytes(bytes)} em PDFs guardados
          <small>
            {state === 'done'
              ? 'Espaço liberado. O que você marcou para manter continua aqui.'
              : 'Liberar espaço tira só as cópias que você não marcou para manter. No Drive nada muda.'}
          </small>
        </span>
        <button className="button" onClick={() => void free()} disabled={state === 'busy' || bytes === 0}>
          Liberar espaço
        </button>
      </div>
    </>
  );
}

type Toggle = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

function Switch({ name, label, note }: { name: Toggle; label: string; note?: string }) {
  const settings = useSettings();
  return (
    <label className="set-row">
      <span>
        {label}
        {note && <small>{note}</small>}
      </span>
      <input type="checkbox" className="switch" checked={settings[name]} onChange={(e) => updateSettings({ [name]: e.target.checked })} />
    </label>
  );
}
