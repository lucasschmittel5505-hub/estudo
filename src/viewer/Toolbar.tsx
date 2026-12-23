/**
 * Barra de ferramentas solta sobre a página: caneta, marca-texto, borracha, cores rápidas,
 * desfazer e refazer. O pegador leva a barra para as bordas e os cantos (dock.ts).
 * Tocar de novo na ferramenta (ou na cor atual) abre as opções.
 */
import { memo, useCallback, useState, useSyncExternalStore, type CSSProperties } from 'react';

import type { DocumentStore } from '../annotations/documentStore';
import {
  ALL_TOOLS,
  HIGHLIGHTER_PALETTE,
  PALETTE,
  PEN_WIDTH,
  TOOL_NAMES,
  updatePreset,
  updateSettings,
  type Preset,
  type Settings,
  type ToolId,
} from '../settings/settings';
import { Icon } from '../ui/Icon';
import { anchorOf, Popover, type Anchor } from '../ui/Popover';
import { isVertical, useDockDrag } from './dock';
import { stepHistory } from './history';
import { useQuietBar } from './useQuietBar';
import { createPalmGuard } from './palmGuard';

const COLOR_NAMES: Record<string, string> = {
  '#000000': 'Preto', '#5f6368': 'Cinza escuro', '#9aa0a6': 'Cinza', '#ffffff': 'Branco',
  '#1b5fd6': 'Azul', '#0b8a9c': 'Turquesa', '#1e8e3e': 'Verde', '#e0291f': 'Vermelho',
  '#f2700c': 'Laranja', '#8b3fd9': 'Roxo', '#d6246e': 'Rosa', '#7a4a1f': 'Marrom',
  '#ffe14d': 'Amarelo claro', '#8ff08f': 'Verde claro', '#8fd0ff': 'Azul claro',
  '#ff9fd2': 'Rosa claro', '#ffb35c': 'Laranja claro', '#c9a6ff': 'Lilás',
};
const colorName = (c: string) => COLOR_NAMES[c] ?? 'Cor escolhida por você';

const ERASER_MODES = [
  ['stroke', 'Traço inteiro'],
  ['area', 'Só onde passar'],
] as const;

const lowScreen = window.matchMedia('(max-height: 640px)');
const useLowScreen = () =>
  useSyncExternalStore(
    (fn) => {
      lowScreen.addEventListener('change', fn);
      return () => lowScreen.removeEventListener('change', fn);
    },
    () => lowScreen.matches,
  );

type Props = { settings: Settings; ink: DocumentStore | undefined; narrow?: boolean };

export const Toolbar = memo(function Toolbar({ settings, ink, narrow }: Props) {
  const [options, setOptions] = useState<{ anchor: Anchor; side: boolean } | null>(null);
  const low = useLowScreen();
  const { tool, toolbarDock: dock } = settings;
  const preset = tool === 'eraser' ? null : settings.presets[tool];
  const vertical = isVertical(dock);
  // Onde a barra inteira não cabe, a cor atual fica na própria ferramenta.
  const compact = narrow || (vertical && low);
  const drag = useDockDrag(dock);
  useQuietBar(drag.bar);
  const [palmGuard] = useState(() => createPalmGuard());

  /** Barra em pé (nas laterais, ou no iPhone com o painel de páginas): as opções abrem ao lado. */
  const openOptions = (el: HTMLElement) => {
    const bar = drag.bar.current;
    setOptions({ anchor: anchorOf(el), side: !!bar && bar.offsetHeight > bar.offsetWidth });
  };
  const pick = (t: ToolId, el: HTMLElement) => {
    if (t === tool) openOptions(el);
    else updateSettings({ tool: t });
  };

  return (
    <>
      <div ref={drag.ghost} className="dock-ghost" aria-hidden="true" />
      <div ref={drag.bar} className={`toolbar dock dock-${dock}${vertical ? ' vertical' : ''}`} role="toolbar" aria-label="Ferramentas" aria-orientation={vertical ? 'vertical' : 'horizontal'} {...palmGuard}>
        <button className="grip" aria-label="Mover a barra de ferramentas. Arraste, ou use as setas do teclado" {...drag.grip} />
        {ALL_TOOLS.map((t) => (
          <button
            key={t}
            className={t === tool ? 'tool on' : 'tool'}
            onClick={(e) => pick(t, e.currentTarget)}
            aria-pressed={t === tool}
            aria-label={t === tool ? `${TOOL_NAMES[t]}, abrir opções` : TOOL_NAMES[t]}
          >
            <Icon name={t} size={24} tip={t === 'eraser' ? undefined : settings.presets[t].color} />
          </button>
        ))}

        {!compact && (
          <div className="quick">
            {preset?.colors.slice(0, 4).map((c, i) => (
              <Swatch
                key={i}
                color={c}
                on={c === preset.color}
                label={c === preset.color ? `${colorName(c)}, mais cores` : colorName(c)}
                onClick={(el) => {
                  if (c === preset.color) openOptions(el);
                  else if (tool !== 'eraser') updatePreset(tool, { color: c });
                }}
              />
            ))}
            {preset && preset.colors.length < 4 && (
              <button className="swatch more" onClick={(e) => openOptions(e.currentTarget)} aria-label="Mais cores e espessura">
                <Icon name="plus" size={18} />
              </button>
            )}
            {tool === 'eraser' && (
              <button className="quick-text" onClick={(e) => openOptions(e.currentTarget)}>
                {settings.eraser.highlighterOnly ? 'Só grifos' : settings.eraser.mode === 'stroke' ? 'Traço inteiro' : 'Só onde passar'}
              </button>
            )}
          </div>
        )}
        <History ink={ink} />
      </div>

      {options && (
        <Popover anchor={options.anchor} side={options.side} onClose={() => setOptions(null)} className="options" label={`Opções: ${TOOL_NAMES[tool]}`}>
          {tool === 'eraser' ? <EraserOptions settings={settings} /> : <InkOptions tool={tool} settings={settings} />}
        </Popover>
      )}
    </>
  );
});

const never = () => () => undefined;

/** Só estes dois botões acompanham as anotações, e só quando mudam de ligado para desligado. */
const History = memo(function History({ ink }: { ink: DocumentStore | undefined }) {
  const subscribe = useCallback((fn: () => void) => ink?.subscribe(fn) ?? never(), [ink]);
  const canUndo = useSyncExternalStore(subscribe, () => !!ink?.canUndo());
  const canRedo = useSyncExternalStore(subscribe, () => !!ink?.canRedo());
  return (
    <>
      <button className="tool" onClick={() => ink && stepHistory(ink, 'undo')} disabled={!canUndo} aria-label="Desfazer">
        <Icon name="undo" size={22} />
      </button>
      <button className="tool" onClick={() => ink && stepHistory(ink, 'redo')} disabled={!canRedo} aria-label="Refazer">
        <Icon name="redo" size={22} />
      </button>
    </>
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
      {tool === 'pen' && <WidthOptions preset={preset} />}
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

/** Curva do deslizante: os traços finos ocupam mais espaço, para acertar com o dedo. */
const CURVE = 1.6;
const SPAN = PEN_WIDTH.max - PEN_WIDTH.min;
const STEPS = 1000;
const toSlider = (w: number) => Math.round(((w - PEN_WIDTH.min) / SPAN) ** (1 / CURVE) * STEPS);
const clampWidth = (w: number) => Math.min(PEN_WIDTH.max, Math.max(PEN_WIDTH.min, Math.round(w * 10) / 10));
const fromSlider = (v: number) => clampWidth(PEN_WIDTH.min + SPAN * (v / STEPS) ** CURVE);
const inPoints = (w: number) => `${w.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} pt`;

/** Três atalhos de espessura e o ajuste fino. O atalho escolhido guarda o valor do deslizante. */
function WidthOptions({ preset }: { preset: Preset }) {
  const { widths, width, color } = preset;
  const slot = preset.slot !== undefined && widths[preset.slot] === width ? preset.slot : widths.indexOf(width);

  const adjust = (value: number) => {
    const w = clampWidth(value);
    if (w === width) return;
    // Sem atalho marcado (preferência antiga), vale o mais parecido.
    const at = slot >= 0 ? slot : widths.reduce((best, x, i) => (Math.abs(x - width) < Math.abs(widths[best] - width) ? i : best), 0);
    updatePreset('pen', { width: w, slot: at, widths: widths.map((x, i) => (i === at ? w : x)) });
  };

  return (
    <>
      <div className="segmented" role="radiogroup" aria-label="Atalhos de espessura">
        {widths.map((w, i) => (
          <button key={i} role="radio" aria-checked={i === slot} aria-label={`Atalho ${i + 1}, ${inPoints(w)}`} onClick={() => updatePreset('pen', { width: w, slot: i })}>
            <span className="width-line" style={{ height: 1 + w * 2 }} />
          </button>
        ))}
      </div>
      <div className="width-row">
        <input
          type="range"
          className="width-range"
          min={0}
          max={STEPS}
          value={toSlider(width)}
          aria-label="Espessura da caneta"
          aria-valuetext={inPoints(width)}
          onChange={(e) => adjust(fromSlider(Number(e.target.value)))}
          onKeyDown={(e) => {
            const step = { ArrowRight: 0.1, ArrowUp: 0.1, ArrowLeft: -0.1, ArrowDown: -0.1 }[e.key];
            if (!step) return;
            e.preventDefault();
            adjust(width + step);
          }}
        />
        <output className="width-value">{inPoints(width)}</output>
      </div>
      <svg className="width-preview" viewBox="0 0 270 52" aria-hidden="true">
        <path d="M18 34C40 8 58 8 62 26S84 46 102 26S132 8 138 27S162 45 180 26S214 12 252 24" stroke={color} strokeWidth={width * 1.5} />
      </svg>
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
