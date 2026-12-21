/** Ajustes do app: caneta, gestos e conta. */
import { Icon } from '../ui/Icon';
import { updateSettings, useSettings } from './settings';

export function SettingsSheet({ onClose, onLogout }: { onClose: () => void; onLogout?: () => void }) {
  const s = useSettings();
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet settings" role="dialog" aria-label="Ajustes" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-bar">
          <span className="bar-spacer" />
          <div className="sheet-title">Ajustes</div>
          <button className="text-button strong" onClick={onClose}>
            Pronto
          </button>
        </div>
        <div className="sheet-body">
          <h3 className="set-head">Caneta e gestos</h3>
          <div className="set-group">
            <Switch label="Rabiscar por cima apaga" note="Rabisque sobre um traço ou grifo para apagá-lo." value={s.scribbleErase} onChange={(v) => updateSettings({ scribbleErase: v })} />
            <Switch label="Desenhar com o dedo" note="Desligado: só o Apple Pencil anota e o dedo rola a página." value={s.fingerDraws} onChange={(v) => updateSettings({ fingerDraws: v })} />
            <Switch label="Toque com dois dedos desfaz" value={s.twoFingerUndo} onChange={(v) => updateSettings({ twoFingerUndo: v })} />
            <Switch label="Toque com três dedos refaz" value={s.threeFingerRedo} onChange={(v) => updateSettings({ threeFingerRedo: v })} />
          </div>

          <h3 className="set-head">Sincronização</h3>
          <div className="set-group">
            <p className="set-note">
              Suas anotações vão para o próprio PDF no Drive alguns segundos depois que você para de anotar, e também ao sair do PDF ou do app.
              Ao abrir um PDF ou voltar ao app, ele busca a versão mais nova. Anotações feitas em outro aparelho ou em outro programa são juntadas com as daqui.
            </p>
          </div>

          <h3 className="set-head">Diagnóstico</h3>
          <div className="set-group">
            <Switch
              label="Mostrar fluidez"
              note="Mostra no editor quantos quadros por segundo o app desenha e quantos pontos a caneta manda. Útil para medir travadas."
              value={s.showStats}
              onChange={(v) => updateSettings({ showStats: v })}
            />
          </div>

          {onLogout && (
            <>
              <h3 className="set-head">Conta</h3>
              <div className="set-group">
                <button className="set-row danger-row" onClick={onLogout}>
                  <span>Sair da conta Google</span>
                  <Icon name="logout" size={18} />
                </button>
              </div>
              <p className="hint">Sair não apaga nada: as anotações que ainda não foram enviadas continuam guardadas neste aparelho.</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Switch({ label, note, value, onChange }: { label: string; note?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="set-row">
      <span>
        {label}
        {note && <small>{note}</small>}
      </span>
      <input type="checkbox" className="switch" checked={value} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
