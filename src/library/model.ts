/** Tipos e conversões da biblioteca, sem nada de tela. */
import type { LibraryEntry } from '../repo/libraryRepository';
import type { FileRef, RootFolder } from '../storage/localStore';
import type { Settings } from '../settings/settings';

export type Crumb = { id: string; name: string };
export type Place = { view: 'home' } | { view: 'recent' } | { view: 'favorites' } | { view: 'folder'; trail: Crumb[]; /** Aberta direto do início (ou da barra lateral, com uma pasta só). */ fromHome?: boolean };
export type PdfEntry = Extract<LibraryEntry, { kind: 'pdf' }>;
export type OpenContext = { rootId?: string; path: string[] };
/** Um PDF com o caminho até ele. */
export type Item = { entry: PdfEntry; ctx: OpenContext };

/** Um passo atrás: sobe uma pasta. As subpastas também aparecem no início; de uma aberta lá, volta para lá. */
export function placeBack(place: Place): Place {
  if (place.view !== 'folder' || place.trail.length === 1 || (place.trail.length === 2 && place.fromHome)) return { view: 'home' };
  return { ...place, trail: place.trail.slice(0, -1) };
}

/** Uma pasta do caminho mudou de nome. */
export function renameInPlace(place: Place, id: string, name: string): Place {
  if (place.view !== 'folder' || !place.trail.some((c) => c.id === id && c.name !== name)) return place;
  return { ...place, trail: place.trail.map((c) => (c.id === id ? { id, name } : c)) };
}

const shortDate = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' });

export function when(ms: number | string) {
  const d = new Date(ms);
  const days = Math.round((new Date(new Date().toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000);
  if (days <= 0) return 'hoje';
  if (days === 1) return 'ontem';
  return `em ${shortDate.format(d).replace(' de ', ' ').replace('.', '')}`;
}

export const last = (trail: Crumb[]) => trail[trail.length - 1];
export const bare = (name: string) => name.replace(/\.pdf$/i, '');
/**
 * Onde um nome pode mudar de linha: depois de "_" e "." usados como espaço e, com hífen, antes
 * do fim das palavras compridas ("gastroentero-logia"), e não na última letra.
 */
export const soft = (name: string) =>
  name.replace(/([_.])(?=\S)/g, '$1\u200b').replace(/(\p{L}{10,})(logia|grafia|terapia|scopia|patia|tomia)/giu, '$1\u00ad$2');
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true });

export const toRef = ({ entry: e, ctx }: Item): FileRef => ({
  id: e.id,
  name: e.name,
  parentId: e.parentId,
  modifiedTime: e.modifiedTime,
  thumbnailLink: e.thumbnailLink,
  book: e.book,
  size: e.size,
  rootId: ctx.rootId,
  path: ctx.path,
});

export const toItem = (f: FileRef): Item => ({
  entry: { kind: 'pdf', id: f.id, name: f.name, parentId: f.parentId, modifiedTime: f.modifiedTime, size: f.size, thumbnailLink: f.thumbnailLink, book: f.book },
  ctx: { rootId: f.rootId, path: f.path ?? [] },
});

/** Subpastas por nome e PDFs na ordem escolhida. */
export function arrange(list: LibraryEntry[], sort: Settings['librarySort'], openedAt: FileRef[]) {
  const opened = new Map(openedAt.map((r) => [r.id, r.openedAt ?? 0]));
  return {
    folders: list.filter((e) => e.kind === 'folder').sort(byName),
    pdfs: list
      .filter((e): e is PdfEntry => e.kind === 'pdf')
      .sort((a, b) => {
        if (sort === 'modified') return b.modifiedTime.localeCompare(a.modifiedTime);
        if (sort === 'opened') return (opened.get(b.id) ?? 0) - (opened.get(a.id) ?? 0) || byName(a, b);
        return byName(a, b);
      }),
  };
}

export function countOf(list: LibraryEntry[]): string {
  const pdfs = list.filter((e) => e.kind === 'pdf').length;
  const folders = list.length - pdfs;
  const parts = [];
  if (folders) parts.push(folders === 1 ? '1 pasta' : `${folders} pastas`);
  if (pdfs) parts.push(pdfs === 1 ? '1 PDF' : `${pdfs} PDFs`);
  return parts.join(' e ') || 'Sem PDFs';
}

type Found = { folders: Crumb[][]; items: Item[] };

/** Tudo o que o aparelho já conhece: as listas guardadas das pastas, mais recentes e favoritos. */
export async function catalogue(listCached: (id: string) => Promise<LibraryEntry[] | null>, roots: RootFolder[], known: FileRef[]): Promise<Found> {
  const items = new Map<string, Item>(known.map((f) => [f.id, toItem(f)]));
  const folders: Crumb[][] = [];
  let level: Crumb[][] = roots.map((r) => [r]);
  while (level.length && folders.length < 1000) {
    folders.push(...level);
    const lists = await Promise.all(level.map((trail) => listCached(last(trail).id).catch(() => null)));
    const next: Crumb[][] = [];
    lists.forEach((list, i) => {
      const trail = level[i];
      for (const e of list ?? []) {
        if (e.kind === 'folder') next.push([...trail, { id: e.id, name: e.name }]);
        else items.set(e.id, { entry: e, ctx: { rootId: trail[0].id, path: trail.map((c) => c.name) } });
      }
    });
    level = next;
  }
  return { folders, items: [...items.values()] };
}
