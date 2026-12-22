/**
 * Ferramentas: caneta, marca-texto e borracha, com as cores rápidas da ferramenta
 * escolhida ao lado. Tocar de novo na ferramenta (ou na cor atual) abre as opções.
 */
import { memo, useState, type CSSProperties } from 'react';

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

const COLOR_NAMES: Record<string, string> = {
  '#000000': 'Preto', '#5f6368': 'Cinza escuro', '#9aa0a6': 'Cinza', '#ffffff': 'Branco',
  '#1b5fd6': 'Azul', '#0b8a9c': 'Turquesa', '#1e8e3e': 'Verde', '#e0291f': 'Vermelho',
  '#f2700c': 'Laranja', '#8b3fd9': 'Roxo', '#d6246e': 'Rosa', '#7a4a1f': 'Marrom',
  '#ffe14d': 'Amarelo claro', '#8ff08f': 'Verde claro', '#8fd0ff': 'Azul claro',
  '#ff9fd2': 'Rosa claro', '#ffb35c': 'Laranja claro', '#c9a6ff': 'Lilás',
};
const colorName = (c: string) => COLOR_NAMES[c] ?? 'Cor escolhida por você';
const WIDTH_NAMES = ['Fina', 'Média', 'Grossa'];

const ERASER_MODES = [
  ['stroke', 'Traço inteiro'],
  ['area', 'Só onde passar'],
] as const;

export const Toolbar = memo(function Toolbar({ settings, narrow }: { settings: Settings; narrow?: boolean }) {
  const [options, setOptions] = useState<Anchor | null>(null);
  const tool = settings.tool;
  const preset = tool === 'eraser' ? null : settings.presets[tool];

  const pick = (t: ToolId, el: HTMLElement) => {
    if (t === tool) setOptions(anchorOf(el));
    else updateSettings({ tool: t });
  };

  return (
    <div className="toolbar" role="toolbar" aria-label="Ferramentas">
      {ALL_TOOLS.map((t) => (
        <button
          key={t}
          className={t === tool ? 'tool on' : 'tool'}
          onClick={(e) => pick(t, e.currentTarget)}
          aria-pressed={t === tool}
          aria-label={t === tool ? `${TOOL_NAMES[t]}, abrir opções` : TOOL_NAMES[t]}
        >
          <Icon name={t} size={24} />
          {/* No iPhone não cabem as cores rápidas: a cor atual fica na própria ferramenta. */}
          {narrow && t === tool && preset && <span className="tool-color" style={{ background: preset.color }} />}
        </button>
      ))}

      {!narrow && (
        <div className="quick">
          {preset?.colors.slice(0, 4).map((c, i) => (
            <Swatch
              key={i}
              color={c}
              on={c === preset.color}
              label={c === preset.color ? `${colorName(c)}, mais cores` : colorName(c)}
              onClick={(el) => {
                if (c === preset.color) setOptions(anchorOf(el));
                else if (tool !== 'eraser') updatePreset(tool, { color: c });
              }}
            />
          ))}
          {tool === 'eraser' && (
            <button className="quick-text" onClick={(e) => setOptions(anchorOf(e.currentTarget))}>
              {settings.eraser.highlighterOnly ? 'Só grifos' : settings.eraser.mode === 'stroke' ? 'Traço inteiro' : 'Só onde passar'}
              <Icon name="chevron-down" size={14} />
            </button>
          )}
        </div>
      )}

      {options && (
        <Popover anchor={options} onClose={() => setOptions(null)} className="options" label={`Opções: ${TOOL_NAMES[tool]}`}>
          {tool === 'eraser' ? <EraserOptions settings={settings} /> : <InkOptions tool={tool} settings={settings} />}
        </Popover>
      )}
    </div>
  );
});

function EraserOptions({ settings }: { settings: Settings }) {
  const e = settings.eraser;
  const set = (patch: Partial<Settings['eraser']>) => updateSettings({ eraser: { ...e, ...patch } });
  return (
    <>
      <div className="segmented" role="radiogroup" aria-label="O que a borracha apaga">
        {ERASER_MODES.map(([mode, label]) => (
          <button key={mode} role="radio" aria-checked={e.mode === mode} onClick={() => set({ mode })}>
            {label}
          </button>
        ))}
      </div>
      <label className="option-row">
        Apagar só grifos
        <input type="checkbox" className="switch" checked={e.highlighterOnly} onChange={(ev) => set({ highlighterOnly: ev.target.checked })} />
      </label>
      <label className="option-row">
        Tamanho
        <input type="range" min={4} max={30} value={e.size} onChange={(ev) => set({ size: Number(ev.target.value) })} />
      </label>
    </>
  );
}

function InkOptions({ tool, settings }: { tool: 'pen' | 'highlighter'; settings: Settings }) {
  const preset = settings.presets[tool];
  const colors = tool === 'pen' ? [...PALETTE, ...settings.customColors] : HIGHLIGHTER_PALETTE;

  const choose = (c: string) => {
    // A cor escolhida entra no lugar da cor rápida atual.
    const i = preset.colors.indexOf(preset.color);
    const quick = [...preset.colors];
    if (!quick.includes(c)) quick[i < 0 ? 0 : i] = c;
    updatePreset(tool, { color: c, colors: quick });
  };

  return (
    <>
      {preset.widths.length > 0 && (
        <div className="segmented" role="radiogroup" aria-label="Espessura">
          {preset.widths.map((w, i) => (
            <button key={w} role="radio" aria-checked={w === preset.width} aria-label={WIDTH_NAMES[i] ?? `Espessura ${w}`} onClick={() => updatePreset(tool, { width: w })}>
              <span className="width-line" style={{ height: 1 + w * 2.4 }} />
            </button>
          ))}
        </div>
      )}
      <div className="palette">
        {colors.map((c) => (
          <Swatch key={c} color={c} on={c === preset.color} label={colorName(c)} onClick={() => choose(c)} />
        ))}
        {tool === 'pen' && (
          <label className="swatch more">
            <Icon name="plus" size={18} />
            <input
              type="color"
              aria-label="Escolher outra cor"
              value={preset.color}
              onChange={(e) => {
                const c = e.target.value;
                updateSettings((s) => ({ customColors: [...s.customColors.filter((x) => x !== c), c].slice(-6) }));
                choose(c);
              }}
            />
          </label>
        )}
      </div>
    </>
  );
}

function Swatch({ color, on, label, onClick }: { color: string; on: boolean; label: string; onClick: (el: HTMLElement) => void }) {
  return (
    <button
      className={on ? 'swatch on' : 'swatch'}
      style={{ '--swatch': color } as CSSProperties}
      onClick={(e) => onClick(e.currentTarget)}
      aria-label={label}
      aria-pressed={on}
    />
  );
}
