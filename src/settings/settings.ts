/**
 * Preferências do usuário (cores, ferramentas, gestos). Ficam no aparelho e são
 * lidas na hora, sem esperar (localStorage), para o app abrir rápido.
 */
import { useSyncExternalStore } from 'react';

import type { ShapeKind } from '../annotations/model';

export type ToolId = 'pen' | 'pencil' | 'highlighter' | 'eraser' | 'lasso' | 'shape' | 'text' | 'tape';
export const ALL_TOOLS: ToolId[] = ['pen', 'pencil', 'highlighter', 'eraser', 'lasso', 'shape', 'text', 'tape'];

export const TOOL_NAMES: Record<ToolId, string> = {
  pen: 'Caneta',
  pencil: 'Lápis',
  highlighter: 'Marca-texto',
  eraser: 'Borracha',
  lasso: 'Laço',
  shape: 'Formas',
  text: 'Texto',
  tape: 'Fita',
};

export type Preset = { colors: [string, string, string]; widths: [number, number, number]; color: string; width: number };

export type Accent = 'azul' | 'verde' | 'roxo' | 'laranja' | 'rosa' | 'grafite';
export const ACCENTS: Record<Accent, { light: string; dark: string; name: string }> = {
  azul: { light: '#2f5bea', dark: '#6b8cff', name: 'Azul' },
  verde: { light: '#1f8a5b', dark: '#3ecf8e', name: 'Verde' },
  roxo: { light: '#7048e8', dark: '#9d84ff', name: 'Roxo' },
  laranja: { light: '#d9480f', dark: '#ff8a4c', name: 'Laranja' },
  rosa: { light: '#c2255c', dark: '#ff6b9e', name: 'Rosa' },
  grafite: { light: '#3d4451', dark: '#aab2c0', name: 'Grafite' },
};

export type Paper = 'claro' | 'escuro' | 'sepia';
export type Dock = 'top' | 'bottom' | 'left' | 'right';

export type Settings = {
  accent: Accent;
  paper: Paper;
  /** 0 = sem alisamento, 0,6 = bem alisado. */
  smoothing: number;
  scribbleErase: boolean;
  twoFingerUndo: boolean;
  threeFingerRedo: boolean;
  fingerDraws: boolean;
  snapHighlighter: boolean;
  holdToShape: boolean;
  toolbarTools: ToolId[];
  dock: Dock;
  tool: ToolId;
  presets: Record<'pen' | 'pencil' | 'highlighter' | 'shape' | 'text' | 'tape', Preset>;
  eraser: { mode: 'stroke' | 'area'; size: number; highlighterOnly: boolean };
  shape: { kind: ShapeKind; fill: boolean };
  customColors: string[];
  libraryView: 'grid' | 'list';
  librarySort: 'opened' | 'name' | 'modified';
};

export const PALETTE = [
  '#111111', '#5c6370', '#d0d4db', '#ffffff',
  '#d6336c', '#e8590c', '#f59f00', '#2f9e44',
  '#0c8599', '#1c7ed6', '#5f3dc4', '#862e9c',
];

export const HIGHLIGHTER_PALETTE = ['#ffe066', '#8ce99a', '#74c0fc', '#faa2c1', '#ffc078', '#b197fc'];

const DEFAULTS: Settings = {
  accent: 'azul',
  paper: 'claro',
  smoothing: 0.35,
  scribbleErase: true,
  twoFingerUndo: true,
  threeFingerRedo: true,
  fingerDraws: false,
  snapHighlighter: true,
  holdToShape: true,
  toolbarTools: [...ALL_TOOLS],
  dock: 'top',
  tool: 'pen',
  presets: {
    pen: { colors: ['#111111', '#1c7ed6', '#d6336c'], widths: [0.9, 1.4, 2.4], color: '#111111', width: 1.4 },
    pencil: { colors: ['#5c6370', '#111111', '#1c7ed6'], widths: [0.7, 1.1, 1.8], color: '#5c6370', width: 1.1 },
    highlighter: { colors: ['#ffe066', '#8ce99a', '#74c0fc'], widths: [8, 12, 18], color: '#ffe066', width: 12 },
    shape: { colors: ['#111111', '#1c7ed6', '#d6336c'], widths: [1, 1.8, 3], color: '#111111', width: 1.8 },
    text: { colors: ['#111111', '#1c7ed6', '#d6336c'], widths: [10, 13, 18], color: '#111111', width: 13 },
    tape: { colors: ['#91a7ff', '#ffd8a8', '#b2f2bb'], widths: [10, 16, 26], color: '#91a7ff', width: 16 },
  },
  eraser: { mode: 'stroke', size: 8, highlighterOnly: false },
  shape: { kind: 'rect', fill: false },
  customColors: [],
  libraryView: 'grid',
  librarySort: 'opened',
};

const KEY = 'estudo.settings';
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
      presets: { ...DEFAULTS.presets, ...saved.presets },
      eraser: { ...DEFAULTS.eraser, ...saved.eraser },
      shape: { ...DEFAULTS.shape, ...saved.shape },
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

/** Aplica a cor de destaque escolhida nas variáveis de cor da página. */
export function applyAccent(accent: Accent) {
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const color = ACCENTS[accent][dark ? 'dark' : 'light'];
  document.documentElement.style.setProperty('--tint', color);
  document.documentElement.style.setProperty('--tint-soft', `color-mix(in srgb, ${color} 14%, transparent)`);
}
