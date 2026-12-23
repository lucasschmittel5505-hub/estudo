/**
 * PDFs abertos em abas: o nome e o lugar de cada um. O da frente fica carregado, e os
 * últimos usados também, enquanto couberem na memória (ver sync/sessionBank.ts). As abas continuam lá ao voltar para a biblioteca e ao fechar o app.
 */
import type { OpenContext, PdfEntry } from './library/model';

export type OpenTab = { entry: PdfEntry; ctx: OpenContext; usedAt?: number };

export const MAX_TABS = 8;
const demo = typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo');
const KEY = demo ? 'estudo.abas.demo' : 'estudo.abas';

/** Põe o PDF nas abas (ou atualiza a dele, no mesmo lugar). Passou do limite, sai a mais esquecida. */
export function addTab(tabs: OpenTab[], tab: OpenTab, now = Date.now()): OpenTab[] {
  const used = { ...tab, usedAt: now };
  if (tabs.some((t) => t.entry.id === tab.entry.id)) return tabs.map((t) => (t.entry.id === tab.entry.id ? used : t));
  const next = [...tabs, used];
  while (next.length > MAX_TABS) {
    const oldest = next.reduce((a, b) => ((b.usedAt ?? 0) < (a.usedAt ?? 0) ? b : a));
    next.splice(next.indexOf(oldest), 1);
  }
  return next;
}

/** Fecha uma aba. next é o PDF que ocupa o lugar dela: o seguinte ou, na ponta, o anterior. */
export function closeTab(tabs: OpenTab[], id: string): { tabs: OpenTab[]; next: OpenTab | null } {
  const i = tabs.findIndex((t) => t.entry.id === id);
  if (i < 0) return { tabs, next: null };
  const left = tabs.filter((_, k) => k !== i);
  return { tabs: left, next: left[Math.min(i, left.length - 1)] ?? null };
}

/** Pasta tirada do app: os PDFs dela não abrem mais. */
export function keepInRoots(tabs: OpenTab[], roots: { id: string }[]): OpenTab[] {
  const left = tabs.filter((t) => !t.ctx.rootId || roots.some((r) => r.id === t.ctx.rootId));
  return left.length === tabs.length ? tabs : left;
}

/** Um PDF mudou de nome. */
export function renameTab(tabs: OpenTab[], id: string, name: string): OpenTab[] {
  return tabs.map((t) => (t.entry.id === id ? { ...t, entry: { ...t.entry, name } } : t));
}

/** Nomes para as abas. Começo repetido ("Resumo LS - …") sai, para sobrar o que diferencia. */
export function tabNames(names: string[]): string[] {
  const start = (n: string) => n.slice(0, n.indexOf(' - ') + 3);
  return names.map((n) => {
    const head = n.includes(' - ') ? start(n) : '';
    return head && names.filter((o) => o.startsWith(head)).length > 1 && n.length > head.length ? n.slice(head.length) : n;
  });
}

export function loadTabs(): OpenTab[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '[]') as OpenTab[];
    return Array.isArray(saved) ? saved.filter((t) => t?.entry?.id && t.ctx).slice(0, MAX_TABS) : [];
  } catch {
    return [];
  }
}

export function saveTabs(tabs: OpenTab[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(tabs));
  } catch {
    /* armazenamento cheio: as abas valem até fechar o app */
  }
}
