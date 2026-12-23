/**
 * Preferências do usuário (cores, ferramenta, gestos). Ficam no aparelho e são
 * lidas na hora, sem esperar (localStorage), para o app abrir rápido.
 */
import { useSyncExternalStore } from 'react';

export type ToolId = 'pen' | 'highlighter' | 'eraser';
export const ALL_TOOLS: ToolId[] = ['pen', 'highlighter', 'eraser'];

export const TOOL_NAMES: Record<ToolId, string> = {
  pen: 'Caneta',
  highlighter: 'Marca-texto',
  eraser: 'Borracha',
};

/** Cores rápidas e espessuras de uma ferramenta, mais a escolha atual (slot: qual dos atalhos de espessura). */
export type Preset = { colors: string[]; widths: number[]; color: string; width: number; slot?: number };

/** Lugares onde a barra de ferramentas encaixa. Nas laterais ela fica em pé. */
export const DOCKS = ['top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
export type Dock = (typeof DOCKS)[number];

/** Limites da espessura da caneta, em pontos. */
export const PEN_WIDTH = { min: 0.3, max: 6 };

export type Settings = {
  scribbleErase: boolean;
  twoFingerUndo: boolean;
  threeFingerRedo: boolean;
  fingerDraws: boolean;
  /** Parar a caneta no fim do traço deixa a linha reta. */
  holdToStraighten: boolean;
  /** Mostra quadros por segundo no editor (diagnóstico). */
  showStats: boolean;
  tool: ToolId;
  presets: Record<'pen' | 'highlighter', Preset>;
  /** v: 2 depois do padrão novo (só onde passar, um pouco maior). */
  eraser: { mode: 'stroke' | 'area'; size: number; highlighterOnly: boolean; v?: 2 };
  customColors: string[];
  toolbarDock: Dock;
  /** Cor escolhida para cada pasta. */
  folderColors: Record<string, string>;
  libraryView: 'grid' | 'list';
  librarySort: 'opened' | 'name' | 'modified';
};

export const PALETTE = [
  '#000000', '#5f6368', '#9aa0a6', '#ffffff',
  '#1b5fd6', '#0b8a9c', '#1e8e3e', '#e0291f',
  '#f2700c', '#8b3fd9', '#d6246e', '#7a4a1f',
];

/** Cores das pastas: legíveis no claro e no escuro. */
export const FOLDER_PALETTE: [string, string][] = [
  ['#c4544a', 'Vermelho'], ['#cb7430', 'Laranja'], ['#ac8720', 'Ocre'], ['#4a9560', 'Verde'],
  ['#358d96', 'Turquesa'], ['#4a7ec6', 'Azul'], ['#8b69b9', 'Roxo'], ['#bb5b89', 'Rosa'],
];

export const HIGHLIGHTER_PALETTE = ['#ffe14d', '#8ff08f', '#8fd0ff', '#ff9fd2', '#ffb35c', '#c9a6ff'];

const DEFAULTS: Settings = {
  scribbleErase: true,
  twoFingerUndo: true,
  threeFingerRedo: true,
  fingerDraws: false,
  holdToStraighten: true,
  showStats: false,
  tool: 'pen',
  presets: {
    pen: { colors: ['#000000', '#1b5fd6', '#e0291f'], widths: [0.8, 1.3, 2.2], color: '#000000', width: 1.3 },
    highlighter: { colors: ['#ffe14d', '#8ff08f', '#8fd0ff', '#ff9fd2'], widths: [], color: '#ffe14d', width: 0 },
  },
  eraser: { mode: 'area', size: 12, highlighterOnly: false, v: 2 },
  customColors: [],
  toolbarDock: 'top',
  folderColors: {},
  libraryView: 'grid',
  librarySort: 'opened',
};

const KEY = 'margem.settings.v2';
let current: Settings = load();
const listeners = new Set<() => void>();

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const saved = JSON.parse(raw) as Partial<Settings>;
    return {
      ...DEFAULTS,
      ...saved,
      tool: ALL_TOOLS.includes(saved.tool as ToolId) ? (saved.tool as ToolId) : 'pen',
      toolbarDock: DOCKS.includes(saved.toolbarDock as Dock) ? (saved.toolbarDock as Dock) : 'top',
      presets: { ...DEFAULTS.presets, ...saved.presets },
      // Preferência antiga: passa uma vez para o padrão novo, mantendo um tamanho escolhido à mão.
      eraser: saved.eraser?.v === 2 ? { ...DEFAULTS.eraser, ...saved.eraser } : { ...DEFAULTS.eraser, size: saved.eraser && saved.eraser.size !== 9 ? saved.eraser.size : DEFAULTS.eraser.size },
    };
  } catch {
    return DEFAULTS;
  }
}

export function getSettings(): Settings {
  return current;
}

export function updateSettings(patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)) {
  const p = typeof patch === 'function' ? patch(current) : patch;
  current = { ...current, ...p };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* armazenamento cheio ou bloqueado: segue só na memória */
  }
  listeners.forEach((fn) => fn());
}

export function updatePreset(tool: keyof Settings['presets'], patch: Partial<Preset>) {
  updateSettings((s) => ({ presets: { ...s.presets, [tool]: { ...s.presets[tool], ...patch } } }));
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, getSettings, getSettings);
}
