/**
 * Barra de ferramentas do editor: ferramentas, 4 cores rápidas e espessura.
 * Tocar de novo na ferramenta ativa abre as opções dela.
 */
import { useState } from 'react';

import type { ShapeKind } from '../annotations/model';
import {
  HIGHLIGHTER_PALETTE,
  PALETTE,
  TOOL_NAMES,
  updatePreset,
  updateSettings,
  type Preset,
  type Settings,
  type ToolId,
} from '../settings/settings';
import { Icon } from '../ui/Icon';
import { anchorOf, Popover, type Anchor } from '../ui/Popover';

export type PresetTool = keyof Settings['presets'];
export const presetKey = (t: ToolId): PresetTool | null => (t === 'eraser' || t === 'lasso' ? null : t);

const TOOL_ICONS: Record<ToolId, string> = {
  pen: 'pen',
  pencil: 'pencil',
  highlighter: 'highlighter',
  eraser: 'eraser',
  lasso: 'lasso',
  shape: 'shapes',
  text: 'text',
  tape: 'tape',
};

const SHAPES: { kind: ShapeKind; name: string }[] = [
  { kind: 'line', name: 'Linha' },
  { kind: 'arrow', name: 'Seta' },
  { kind: 'rect', name: 'Retângulo' },
  { kind: 'ellipse', name: 'Círculo' },
  { kind: 'triangle', name: 'Triângulo' },
];

export function Toolbar({ settings, vertical = false }: { settings: Settings; vertical?: boolean }) {
  const [options, setOptions] = useState<Anchor | null>(null);
  const [stylePop, setStylePop] = useState<Anchor | null>(null);
  const tool = settings.tool;
  const key = presetKey(tool);
  const preset = key ? settings.presets[key] : null;

  const pick = (t: ToolId, el: HTMLElement) => {
    if (t === tool) setOptions(anchorOf(el));
    else updateSettings({ tool: t });
  };

  return (
    <div className={vertical ? 'toolbar vertical' : 'toolbar'} role="toolbar" aria-label="Ferramentas">
      {settings.toolbarTools.map((t) => (
        <button
          key={t}
          className={t === tool ? 'tool on' : 'tool'}
          onClick={(e) => pick(t, e.currentTarget)}
          aria-pressed={t === tool}
          aria-label={TOOL_NAMES[t]}
          title={TOOL_NAMES[t]}
        >
          <Icon name={t === 'shape' ? settings.shape.kind : TOOL_ICONS[t]} size={19} />
        </button>
      ))}

      <span className="bar-divider" />
      {/* Espaço fixo: as ferramentas não mudam de lugar ao trocar de ferramenta. */}
      <div className="tool-style">
      {preset && key && (
        <>
          <div className="swatches">
            {preset.colors.slice(0, 4).map((c, i) => (
              <button
                key={i}
                className={c === preset.color ? 'swatch on' : 'swatch'}
                onClick={(e) => (c === preset.color ? setStylePop(anchorOf(e.currentTarget)) : updatePreset(key, { color: c }))}
                aria-label={`Cor ${i + 1}`}
              >
                <span style={{ background: c }} />
              </button>
            ))}
          </div>
          <span className="bar-divider" />
          <button className="width-button" onClick={(e) => setStylePop(anchorOf(e.currentTarget))} aria-label="Cor e espessura">
            {key === 'text' ? (
              <span className="width-text">{Math.round(preset.width)}</span>
            ) : (
              <span className="width-line" style={{ height: Math.max(1.5, Math.min(9, preset.width * (key === 'highlighter' || key === 'tape' ? 0.45 : 1.6))) }} />
            )}
            <Icon name="chevron-down" size={13} />
          </button>
        </>
      )}
      {tool === 'eraser' && (
        <button className="chip-button" onClick={(e) => setOptions(anchorOf(e.currentTarget))}>
          {settings.eraser.mode === 'stroke' ? 'Borracha: traço inteiro' : 'Borracha: por área'}
        </button>
      )}
      {tool === 'lasso' && <span className="tool-hint">Contorne para selecionar</span>}
      </div>

      {options && <ToolOptions tool={tool} settings={settings} anchor={options} onClose={() => setOptions(null)} />}
      {stylePop && key && preset && <StylePopover tool={key} preset={preset} anchor={stylePop} onClose={() => setStylePop(null)} custom={settings.customColors} />}
    </div>
  );
}

function StylePopover({ tool, preset, anchor, onClose, custom }: { tool: PresetTool; preset: Preset; anchor: Anchor; onClose: () => void; custom: string[] }) {
  const palette = tool === 'highlighter' || tool === 'tape' ? [...HIGHLIGHTER_PALETTE, ...PALETTE.slice(4, 10)] : PALETTE;
  const slot = Math.max(0, preset.colors.indexOf(preset.color));
  const setColor = (c: string) => {
    const colors = [...preset.colors];
    colors[slot] = c;
    updatePreset(tool, { color: c, colors });
  };
  const range = tool === 'text' ? [8, 32] : tool === 'highlighter' || tool === 'tape' ? [4, 32] : [0.4, 6];
  return (
    <Popover anchor={anchor} onClose={onClose} className="style-pop" label="Cor e espessura">
      <p className="pop-title">{tool === 'text' ? 'Tamanho da letra' : 'Espessura'}</p>
      <div className="width-presets">
        {preset.widths.map((w, i) => (
          <button key={i} className={w === preset.width ? 'width-preset on' : 'width-preset'} onClick={() => updatePreset(tool, { width: w })}>
            {tool === 'text' ? <span>{w}</span> : <span className="width-dot" style={{ width: dotSize(tool, w), height: dotSize(tool, w) }} />}
          </button>
        ))}
      </div>
      <input
        className="slider"
        type="range"
        min={range[0]}
        max={range[1]}
        step={tool === 'text' ? 1 : 0.1}
        value={preset.width}
        onChange={(e) => {
          const w = Number(e.target.value);
          const widths = [...preset.widths];
          const i = widths.indexOf(preset.width);
          if (i >= 0) widths[i] = w;
          updatePreset(tool, { width: w, widths });
        }}
        aria-label="Espessura"
      />
      <p className="pop-title">Cor</p>
      <p className="pop-note">Troca a cor rápida selecionada.</p>
      <div className="palette">
        {[...palette, ...custom].map((c) => (
          <button key={c} className={c === preset.color ? 'swatch on' : 'swatch'} onClick={() => setColor(c)} aria-label={c}>
            <span style={{ background: c }} />
          </button>
        ))}
        <label className="swatch custom" aria-label="Outra cor">
          <input
            type="color"
            value={preset.color}
            onChange={(e) => {
              setColor(e.target.value);
              updateSettings((s) => ({ customColors: [...new Set([...s.customColors, e.target.value])].slice(-8) }));
            }}
          />
          <Icon name="plus" size={14} />
        </label>
      </div>
    </Popover>
  );
}

const dotSize = (tool: PresetTool, w: number) => Math.max(3, Math.min(22, tool === 'highlighter' || tool === 'tape' ? w * 0.8 : w * 4));

function Toggle({ label, value, onChange, note }: { label: string; value: boolean; onChange: (v: boolean) => void; note?: string }) {
  return (
    <label className="toggle-row">
      <span>
        {label}
        {note && <small>{note}</small>}
      </span>
      <input type="checkbox" className="switch" checked={value} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function ToolOptions({ tool, settings, anchor, onClose }: { tool: ToolId; settings: Settings; anchor: Anchor; onClose: () => void }) {
  return (
    <Popover anchor={anchor} onClose={onClose} className="options-pop" label={`Opções: ${TOOL_NAMES[tool]}`}>
      <p className="pop-title">{TOOL_NAMES[tool]}</p>
      {(tool === 'pen' || tool === 'pencil') && (
        <>
          <Toggle label="Segurar para endireitar" note="Pare a caneta no fim do traço para virar linha ou forma." value={settings.holdToShape} onChange={(v) => updateSettings({ holdToShape: v })} />
          <Toggle label="Apagar riscando" note="Rabisque por cima para apagar." value={settings.scribbleErase} onChange={(v) => updateSettings({ scribbleErase: v })} />
          <SmoothSlider settings={settings} />
        </>
      )}
      {tool === 'highlighter' && (
        <Toggle label="Grudar na linha do texto" note="O traço fica reto, na altura da linha." value={settings.snapHighlighter} onChange={(v) => updateSettings({ snapHighlighter: v })} />
      )}
      {tool === 'eraser' && (
        <>
          <div className="segmented wide" role="group">
            <button aria-pressed={settings.eraser.mode === 'stroke'} onClick={() => updateSettings((s) => ({ eraser: { ...s.eraser, mode: 'stroke' } }))}>
              Traço inteiro
            </button>
            <button aria-pressed={settings.eraser.mode === 'area'} onClick={() => updateSettings((s) => ({ eraser: { ...s.eraser, mode: 'area' } }))}>
              Por área
            </button>
          </div>
          <label className="slider-row">
            <span>Tamanho</span>
            <input
              className="slider"
              type="range"
              min={4}
              max={40}
              value={settings.eraser.size}
              onChange={(e) => updateSettings((s) => ({ eraser: { ...s.eraser, size: Number(e.target.value) } }))}
            />
          </label>
          <Toggle
            label="Só marca-texto"
            value={settings.eraser.highlighterOnly}
            onChange={(v) => updateSettings((s) => ({ eraser: { ...s.eraser, highlighterOnly: v } }))}
          />
        </>
      )}
      {tool === 'shape' && (
        <>
          <div className="shape-grid">
            {SHAPES.map((s) => (
              <button
                key={s.kind}
                className={settings.shape.kind === s.kind ? 'shape-option on' : 'shape-option'}
                onClick={() => updateSettings((st) => ({ shape: { ...st.shape, kind: s.kind } }))}
              >
                <Icon name={s.kind} size={20} />
                <span>{s.name}</span>
              </button>
            ))}
          </div>
          <Toggle label="Preencher" value={settings.shape.fill} onChange={(v) => updateSettings((s) => ({ shape: { ...s.shape, fill: v } }))} />
        </>
      )}
      {tool === 'lasso' && <p className="pop-note">Contorne o que quer selecionar. Arraste para mover e use a alça do canto para mudar o tamanho.</p>}
      {tool === 'text' && <p className="pop-note">Toque na página para escrever. Toque num texto para editar.</p>}
      {tool === 'tape' && <p className="pop-note">Arraste para cobrir um trecho. Toque na fita, com o dedo ou a caneta, para mostrar ou esconder.</p>}
    </Popover>
  );
}

function SmoothSlider({ settings }: { settings: Settings }) {
  return (
    <label className="slider-row">
      <span>Alisamento</span>
      <input
        className="slider"
        type="range"
        min={0}
        max={0.6}
        step={0.05}
        value={settings.smoothing}
        onChange={(e) => updateSettings({ smoothing: Number(e.target.value) })}
      />
    </label>
  );
}
