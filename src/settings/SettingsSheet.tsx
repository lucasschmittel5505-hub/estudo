/** Ajustes completos: aparência, caneta e gestos, barra de ferramentas e conta. */
import {
  ACCENTS,
  ALL_TOOLS,
  PAPER_NAMES,
  TOOL_NAMES,
  updateSettings,
  useSettings,
  type Accent,
  type Dock,
  type Paper,
  type ToolId,
} from './settings';
import { Icon } from '../ui/Icon';

const DOCKS: { id: Dock; name: string }[] = [
  { id: 'top', name: 'No topo' },
  { id: 'bottom', name: 'Embaixo' },
  { id: 'left', name: 'À esquerda' },
  { id: 'right', name: 'À direita' },
];

export function SettingsSheet({ onClose, onLogout }: { onClose: () => void; onLogout?: () => void }) {
  const s = useSettings();

  const toggleTool = (t: ToolId) => {
    const on = s.toolbarTools.includes(t);
    if (on && s.toolbarTools.length === 1) return;
    updateSettings({ toolbarTools: on ? s.toolbarTools.filter((x) => x !== t) : ALL_TOOLS.filter((x) => x === t || s.toolbarTools.includes(x)) });
  };
  const move = (t: ToolId, d: -1 | 1) => {
    const list = [...s.toolbarTools];
    const i = list.indexOf(t);
    const j = i + d;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    updateSettings({ toolbarTools: list });
  };
  const ordered = [...s.toolbarTools, ...ALL_TOOLS.filter((t) => !s.toolbarTools.includes(t))];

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
          <h3 className="set-head">Aparência</h3>
          <div className="set-group">
            <div className="set-row">
              <span>Cor do app</span>
              <div className="accent-row">
                {(Object.keys(ACCENTS) as Accent[]).map((a) => (
                  <button
                    key={a}
                    className={s.accent === a ? 'swatch on' : 'swatch'}
                    onClick={() => updateSettings({ accent: a })}
                    aria-label={ACCENTS[a].name}
                    title={ACCENTS[a].name}
                  >
                    <span style={{ background: ACCENTS[a].light }} />
                  </button>
                ))}
              </div>
            </div>
            <div className="set-row">
              <span>
                Fundo das páginas
                <small>O escuro e o sépia trocam as cores do PDF por duas: fundo e letra.</small>
              </span>
              <div className="segmented" role="group">
                {(['claro', 'sepia', 'escuro'] as Paper[]).map((p) => (
                  <button key={p} aria-pressed={s.paper === p} onClick={() => updateSettings({ paper: p })}>
                    {PAPER_NAMES[p]}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <h3 className="set-head">Caneta e gestos</h3>
          <div className="set-group">
            <label className="set-row">
              <span>
                Alisamento do traço
                <small>Mais alisado deixa a letra mais redonda, com um pouco mais de atraso.</small>
              </span>
              <input className="slider" type="range" min={0} max={0.6} step={0.05} value={s.smoothing} onChange={(e) => updateSettings({ smoothing: Number(e.target.value) })} />
            </label>
            <Switch label="Apagar riscando" note="Rabisque por cima de um traço para apagá-lo." value={s.scribbleErase} onChange={(v) => updateSettings({ scribbleErase: v })} />
            <Switch label="Segurar para endireitar" note="Pare a caneta no fim do traço para virar linha ou forma." value={s.holdToShape} onChange={(v) => updateSettings({ holdToShape: v })} />
            <Switch label="Marca-texto gruda na linha" value={s.snapHighlighter} onChange={(v) => updateSettings({ snapHighlighter: v })} />
            <Switch label="Desenhar com o dedo" note="Desligado: só o Apple Pencil desenha e o dedo rola a página." value={s.fingerDraws} onChange={(v) => updateSettings({ fingerDraws: v })} />
            <Switch label="Toque com dois dedos desfaz" value={s.twoFingerUndo} onChange={(v) => updateSettings({ twoFingerUndo: v })} />
            <Switch label="Toque com três dedos refaz" value={s.threeFingerRedo} onChange={(v) => updateSettings({ threeFingerRedo: v })} />
          </div>

          <h3 className="set-head">Barra de ferramentas</h3>
          <div className="set-group">
            <div className="set-row">
              <span>
                Posição
                <small>No iPhone e no iPad em pé, a barra do topo desce para baixo.</small>
              </span>
              <div className="segmented" role="group">
                {DOCKS.map((d) => (
                  <button key={d.id} aria-pressed={s.dock === d.id} onClick={() => updateSettings({ dock: d.id })}>
                    {d.name}
                  </button>
                ))}
              </div>
            </div>
            {ordered.map((t) => {
              const on = s.toolbarTools.includes(t);
              const i = s.toolbarTools.indexOf(t);
              return (
                <div key={t} className="set-row tool-row">
                  <label className="tool-check">
                    <input type="checkbox" className="switch" checked={on} onChange={() => toggleTool(t)} />
                    <span>{TOOL_NAMES[t]}</span>
                  </label>
                  {on && (
                    <span className="order">
                      <button className="icon-button" onClick={() => move(t, -1)} disabled={i === 0} aria-label={`Subir ${TOOL_NAMES[t]}`}>
                        <Icon name="chevron-left" size={16} />
                      </button>
                      <button className="icon-button" onClick={() => move(t, 1)} disabled={i === s.toolbarTools.length - 1} aria-label={`Descer ${TOOL_NAMES[t]}`}>
                        <Icon name="chevron-right" size={16} />
                      </button>
                    </span>
                  )}
                </div>
              );
            })}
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
              <p className="hint">Sair não apaga nada: as anotações que ainda não foram enviadas continuam guardadas no iPad.</p>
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
