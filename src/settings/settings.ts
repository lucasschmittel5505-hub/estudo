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

/** Cores rápidas e espessuras de uma ferramenta, mais a escolha atual. */
export type Preset = { colors: string[]; widths: number[]; color: string; width: number };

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
  eraser: { mode: 'stroke' | 'area'; size: number; highlighterOnly: boolean };
  customColors: string[];
  libraryView: 'grid' | 'list';
  librarySort: 'opened' | 'name' | 'modified';
};

export const PALETTE = [
  '#000000', '#5f6368', '#9aa0a6', '#ffffff',
  '#1b5fd6', '#0b8a9c', '#1e8e3e', '#e0291f',
  '#f2700c', '#8b3fd9', '#d6246e', '#7a4a1f',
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
  eraser: { mode: 'stroke', size: 9, highlighterOnly: false },
  customColors: [],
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
      presets: { ...DEFAULTS.presets, ...saved.presets },
      eraser: { ...DEFAULTS.eraser, ...saved.eraser },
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
