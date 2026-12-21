/**
 * Barra de ferramentas: caneta, marca-texto e borracha, e ao lado as cores e
 * espessuras da ferramenta escolhida. Tocar de novo na ferramenta abre as opções dela.
 */
import { useState } from 'react';

import {
  ALL_TOOLS,
  HIGHLIGHTER_PALETTE,
  PALETTE,
  TOOL_NAMES,
  updatePreset,
  updateSettings,
  type Settings,
  type ToolId,
} from '../settings/settings';
import { Icon } from '../ui/Icon';
import { anchorOf, Popover, type Anchor } from '../ui/Popover';

export function Toolbar({ settings }: { settings: Settings }) {
  const [options, setOptions] = useState<{ tool: ToolId; anchor: Anchor } | null>(null);
  const [palette, setPalette] = useState<Anchor | null>(null);
  const tool = settings.tool;

  const pick = (t: ToolId, el: HTMLElement) => {
    if (t === tool) setOptions({ tool: t, anchor: anchorOf(el) });
    else updateSettings({ tool: t });
  };

  const preset = tool === 'eraser' ? null : settings.presets[tool];

  return (
    <div className="toolbar" role="toolbar" aria-label="Ferramentas">
      <div className="tool-group">
        {ALL_TOOLS.map((t) => (
          <button
            key={t}
            className={t === tool ? 'tool on' : 'tool'}
            onClick={(e) => pick(t, e.currentTarget)}
            aria-pressed={t === tool}
            aria-label={TOOL_NAMES[t]}
            title={TOOL_NAMES[t]}
          >
            <Icon name={t} size={21} />
          </button>
        ))}
      </div>

      <span className="tool-sep" aria-hidden />

      <div className="tool-style">
        {preset && tool !== 'eraser' && (
          <>
            {preset.colors.map((c, i) => (
              <button
                key={i}
                className={c === preset.color ? 'swatch on' : 'swatch'}
                style={{ '--swatch': c } as React.CSSProperties}
                onClick={(e) => {
                  if (c === preset.color) setPalette(anchorOf(e.currentTarget));
                  else updatePreset(tool, { color: c });
                }}
                aria-label={c === preset.color ? 'Mais cores' : `Cor ${i + 1}`}
              />
            ))}
            {tool === 'pen' && (
              <>
                <span className="tool-sep thin" aria-hidden />
                {preset.widths.map((w) => (
                  <button
                    key={w}
                    className={w === preset.width ? 'width-dot on' : 'width-dot'}
                    onClick={() => updatePreset('pen', { width: w })}
                    aria-label={`Espessura ${w}`}
                  >
                    <span style={{ width: 3 + w * 3, height: 3 + w * 3 }} />
                  </button>
                ))}
              </>
            )}
          </>
        )}
        {tool === 'eraser' && (
          <button className="chip" onClick={(e) => setOptions({ tool: 'eraser', anchor: anchorOf(e.currentTarget) })}>
            {settings.eraser.mode === 'stroke' ? 'Traço inteiro' : 'Por área'}
            {settings.eraser.highlighterOnly ? ', só grifos' : ''}
            <Icon name="chevron-down" size={14} />
          </button>
        )}
      </div>

      {options && (
        <Popover anchor={options.anchor} onClose={() => setOptions(null)} label={`Opções: ${TOOL_NAMES[options.tool]}`}>
          <ToolOptions tool={options.tool} settings={settings} />
        </Popover>
      )}
      {palette && tool !== 'eraser' && (
        <Popover anchor={palette} onClose={() => setPalette(null)} label="Cores">
          <ColorPicker tool={tool} settings={settings} onDone={() => setPalette(null)} />
        </Popover>
      )}
    </div>
  );
}

function ToolOptions({ tool, settings }: { tool: ToolId; settings: Settings }) {
  if (tool === 'eraser') {
    const e = settings.eraser;
    const set = (patch: Partial<Settings['eraser']>) => updateSettings({ eraser: { ...e, ...patch } });
    return (
      <div className="options">
        <div className="segmented" role="radiogroup" aria-label="Como apagar">
          <button className={e.mode === 'stroke' ? 'on' : ''} onClick={() => set({ mode: 'stroke' })} role="radio" aria-checked={e.mode === 'stroke'}>
            Traço inteiro
          </button>
          <button className={e.mode === 'area' ? 'on' : ''} onClick={() => set({ mode: 'area' })} role="radio" aria-checked={e.mode === 'area'}>
            Por área
          </button>
        </div>
        <label className="option-row">
          <span>Só marca-texto</span>
          <input type="checkbox" className="switch" checked={e.highlighterOnly} onChange={(ev) => set({ highlighterOnly: ev.target.checked })} />
        </label>
        <label className="option-row column">
          <span>Tamanho</span>
          <input type="range" min={4} max={30} value={e.size} onChange={(ev) => set({ size: Number(ev.target.value) })} />
        </label>
      </div>
    );
  }
  if (tool === 'pen') {
    return (
      <div className="options">
        <label className="option-row">
          <span>Rabiscar por cima apaga</span>
          <input
            type="checkbox"
            className="switch"
            checked={settings.scribbleErase}
            onChange={(ev) => updateSettings({ scribbleErase: ev.target.checked })}
          />
        </label>
        <ColorPicker tool="pen" settings={settings} />
      </div>
    );
  }
  return (
    <div className="options">
      <p className="hint">Arraste sobre o texto para grifar. Em páginas escaneadas, o grifo vira uma faixa reta.</p>
      <ColorPicker tool="highlighter" settings={settings} />
    </div>
  );
}

function ColorPicker({ tool, settings, onDone }: { tool: 'pen' | 'highlighter'; settings: Settings; onDone?: () => void }) {
  const preset = settings.presets[tool];
  const colors = tool === 'pen' ? [...PALETTE, ...settings.customColors] : HIGHLIGHTER_PALETTE;
  const choose = (c: string) => {
    // A cor escolhida entra no lugar da cor rápida atual.
    const i = preset.colors.indexOf(preset.color);
    const quick = [...preset.colors];
    if (!quick.includes(c)) quick[i < 0 ? 0 : i] = c;
    updatePreset(tool, { color: c, colors: quick });
    onDone?.();
  };
  return (
    <div className="palette">
      {colors.map((c) => (
        <button
          key={c}
          className={c === preset.color ? 'swatch on' : 'swatch'}
          style={{ '--swatch': c } as React.CSSProperties}
          onClick={() => choose(c)}
          aria-label={`Cor ${c}`}
        />
      ))}
      {tool === 'pen' && (
        <label className="swatch custom" aria-label="Outra cor">
          <input
            type="color"
            value={preset.color}
            onChange={(e) => {
              const c = e.target.value;
              updateSettings((s) => ({ customColors: [...s.customColors.filter((x) => x !== c), c].slice(-6) }));
              choose(c);
            }}
          />
          <Icon name="plus" size={14} />
        </label>
      )}
    </div>
  );
}
