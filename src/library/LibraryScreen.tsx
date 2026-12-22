/**
 * Biblioteca: uma superfície só. Cada pasta escolhida é uma região com as subpastas já à
 * vista. Entrar numa pasta troca o conteúdo, não a tela.
 * Tudo aparece na hora com o que está guardado no aparelho e se atualiza por trás.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import { AuthError } from '../auth/googleAuth';
import type { LibraryEntry, LibraryRepository } from '../repo/libraryRepository';
import type { Services } from '../services';
import { FOLDER_PALETTE, updateSettings, useSettings, type Settings } from '../settings/settings';
import type { FileRef, PendingSave, RootFolder, ViewState } from '../storage/localStore';
import { addFolderBack, removeFolder } from '../sync/folders';
import type { OfflineFileState, OfflineLibrary, OfflineSnapshot } from '../sync/contracts';
import { Icon } from '../ui/Icon';
import { anchorOf, Menu, type Anchor, type MenuItem } from '../ui/Popover';
import initial from '../ui/acanto.svg';
import { SyncButton } from '../ui/SyncButton';
import { useHold } from '../ui/useHold';
import { canOpen, DEVICE, fileState, useOffline, useSyncState } from '../ui/useSync';
import { FolderPicker } from './FolderPicker';

export type Crumb = { id: string; name: string };
export type Place = { view: 'home' } | { view: 'recent' } | { view: 'favorites' } | { view: 'folder'; trail: Crumb[] };

/** Um passo atrás. As subpastas já aparecem no início, então delas se volta direto para lá. */
export function placeBack(place: Place): Place {
  return place.view === 'folder' && place.trail.length > 2 ? { view: 'folder', trail: place.trail.slice(0, -1) } : { view: 'home' };
}
export type PdfEntry = Extract<LibraryEntry, { kind: 'pdf' }>;
export type OpenContext = { rootId?: string; path: string[] };

type Props = {
  services: Services;
  place: Place;
  onPlace: (p: Place) => void;
  onOpen: (entry: PdfEntry, ctx: OpenContext) => void;
  onSettings: () => void;
  onLogout?: () => void;
  /** Muda quando algo foi enviado, para atualizar a tela. */
  refreshKey: number;
  notice: string | null;
  onDismissNotice: () => void;
};

/** Um PDF com o caminho até ele. */
type Item = { entry: PdfEntry; ctx: OpenContext };

// ---------------------------------------------------------------- Textos e conversões

const shortDate = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' });

function when(ms: number | string) {
  const d = new Date(ms);
  const days = Math.round((new Date(new Date().toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000);
  if (days <= 0) return 'hoje';
  if (days === 1) return 'ontem';
  return `em ${shortDate.format(d).replace(' de ', ' ').replace('.', '')}`;
}

export const bare = (name: string) => name.replace(/\.pdf$/i, '');
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true });

const toRef = ({ entry: e, ctx }: Item): FileRef => ({
  id: e.id,
  name: e.name,
  parentId: e.parentId,
  modifiedTime: e.modifiedTime,
  thumbnailLink: e.thumbnailLink,
  size: e.size,
  rootId: ctx.rootId,
  path: ctx.path,
});

export const toItem = (f: FileRef): Item => ({
  entry: { kind: 'pdf', id: f.id, name: f.name, parentId: f.parentId, modifiedTime: f.modifiedTime, size: f.size, thumbnailLink: f.thumbnailLink },
  ctx: { rootId: f.rootId, path: f.path ?? [] },
});

/** Pastas já vistas nesta sessão: voltar a elas é instantâneo. */
const seen = new Map<string, LibraryEntry[]>();

// ---------------------------------------------------------------- Tela

export function LibraryScreen(props: Props) {
  const { services, place, onPlace, onOpen, onSettings, onLogout, refreshKey, notice, onDismissNotice } = props;
  const { repo, store } = services;
  const { sync, offline } = services;
  const settings = useSettings();
  const state = useSyncState(sync);
  const kept = useOffline(services);
  const [roots, setRoots] = useState<RootFolder[] | null>(null);
  const [recents, setRecents] = useState<FileRef[]>([]);
  const [favorites, setFavorites] = useState<FileRef[]>([]);
  const [views, setViews] = useState<Record<string, ViewState>>({});
  const [pending, setPending] = useState<PendingSave[]>([]);
  const [picking, setPicking] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const [r, rec, fav, v, p] = await Promise.all([repo.roots(), store.getRecents(), store.getFavorites(), store.getAllViews(), store.listPending()]);
    setRoots(r);
    setRecents(rec);
    setFavorites(fav);
    setViews(v);
    setPending(p);
  }, [repo, store]);

  // Depois de cada envio ou busca, relê o que está guardado.
  useEffect(() => {
    void reload();
  }, [reload, refreshKey, state.lastSyncAt, state.pendingCount, state.busy]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const connect = () => void sync.connect();

  const addRoot = async (f: RootFolder) => {
    await repo.addRoot(f);
    setPicking(false);
    await reload();
    onPlace({ view: 'folder', trail: [f] });
  };

  const removeRoot = async (id: string) => {
    const refused = await removeFolder(services, id);
    await reload();
    if (refused) setToast(refused);
    else onPlace({ view: 'home' });
  };

  const addBack = async (p: PendingSave) => {
    setToast(await addFolderBack(services, p));
    await reload();
  };

  const addFolder = () => {
    if (!state.online) setToast('Para adicionar uma pasta do Drive é preciso internet.');
    else if (!state.connected) connect();
    else setPicking(true);
  };

  const favoriteIds = useMemo(() => new Set(favorites.map((f) => f.id)), [favorites]);
  const pendingIds = useMemo(() => new Set(pending.map((p) => p.fileId)), [pending]);

  const shelf: ShelfContext = {
    repo,
    views,
    favoriteIds,
    pendingIds,
    settings,
    kept,
    offline,
    canOpen: (id) => canOpen(id, state, kept),
    open: ({ entry, ctx }) => {
      if (canOpen(entry.id, state, kept)) onOpen(entry, ctx);
      else setToast(`Este PDF não está guardado no ${DEVICE}. Conecte à internet para abrir.`);
    },
    toggleFavorite: (item) => void store.toggleFavorite(toRef(item)).then(reload),
    removeRoot: (id) => void removeRoot(id),
  };

  const home = () => onPlace({ view: 'home' });
  const { ref: scroller, turn, key } = useScrollMemory(place);

  return (
    <div className="library">
      <main ref={scroller} className="library-main">
        <div key={key} className={`place ${turn}`}>
          {notice && (
            <div className="notice" role="status">
              <Icon name="alert" />
              <p>{notice}</p>
              <button className="text-button" onClick={onDismissNotice}>
                Entendi
              </button>
            </div>
          )}

          {place.view === 'home' && roots && (
            <Home
              shelf={shelf}
              repo={repo}
              roots={roots}
              recents={recents}
              favorites={favorites}
              live={state.online && state.connected}
              lastSyncAt={state.lastSyncAt}
              onAddFolder={addFolder}
              onAll={(view) => onPlace({ view })}
              onFolder={(trail) => onPlace({ view: 'folder', trail })}
              onSettings={onSettings}
              onLogout={onLogout}
            />
          )}
          {place.view === 'recent' && (
            <Collection shelf={shelf} title="Recentes" files={recents} empty="Os PDFs que você abrir aparecem aqui." onBack={home} />
          )}
          {place.view === 'favorites' && <Collection shelf={shelf} title="Favoritos" files={favorites} empty={NO_FAVORITES} onBack={home} />}
          {place.view === 'folder' && (
            <FolderView
              shelf={shelf}
              repo={repo}
              online={state.online}
              connected={state.connected}
              trail={place.trail}
              openedAt={recents}
              onTrail={(trail) => (trail.length ? onPlace({ view: 'folder', trail }) : home())}
              onConnect={connect}
              refreshKey={refreshKey}
              lastSyncAt={state.lastSyncAt}
            />
          )}
        </div>
      </main>

      <SyncButton sync={sync} failed={pending.filter((p) => p.status === 'error')} onAddBack={(p) => void addBack(p)} />
      {toast && (
        <div className="toast" role="status" onClick={() => setToast(null)}>
          {toast}
        </div>
      )}
      {picking && <FolderPicker repo={repo} onPick={(f) => void addRoot(f)} onClose={() => setPicking(false)} />}
    </div>
  );
}

const NO_FAVORITES = 'Para guardar um PDF aqui, toque nos três pontos ao lado do nome dele e escolha “Favoritar”.';

// ---------------------------------------------------------------- Rolagem e passagem entre lugares

/** Onde cada lugar estava rolado. Vale enquanto o app está aberto, inclusive ao sair de um PDF. */
const spots = new Map<string, number>();
let lastPlace: { key: string; depth: number } | null = null;

/** Entrar começa do topo; voltar (de uma pasta ou de um PDF) devolve a rolagem. turn diz para que lado animar. */
function useScrollMemory(place: Place) {
  const key = place.view === 'folder' ? place.trail.map((c) => c.id).join('/') : place.view;
  const depth = place.view === 'home' ? 0 : place.view === 'folder' ? place.trail.length : 1;
  const ref = useRef<HTMLElement>(null);
  const [now, setNow] = useState(() => ({ key, depth, turn: '' }));
  if (now.key !== key) setNow({ key, depth, turn: depth < now.depth ? 'back' : 'enter' });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (lastPlace && lastPlace.key !== key && lastPlace.depth <= depth) spots.delete(key);
    lastPlace = { key, depth };
    let wanted: number | null = spots.get(key) ?? 0;
    // A lista pode chegar aos poucos: tenta de novo a cada vez que o conteúdo cresce.
    const restore = () => {
      if (wanted === null) return;
      el.scrollTop = wanted;
      if (el.scrollTop >= wanted - 1) wanted = null;
    };
    restore();
    const onScroll = () => {
      if (wanted === null) spots.set(key, el.scrollTop);
    };
    const letGo = () => (wanted = null);
    const ro = new ResizeObserver(restore);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('pointerdown', letGo, { passive: true });
    el.addEventListener('wheel', letGo, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('pointerdown', letGo);
      el.removeEventListener('wheel', letGo);
    };
  }, [key, depth]);

  return { ref, key, turn: now.turn };
}

function Header({ title, above, children }: { title: string; above?: ReactNode; children?: ReactNode }) {
  return (
    <header className="lib-header">
      {above}
      <div className="lib-bar">
        <h1>{title}</h1>
        {children && <div className="lib-actions">{children}</div>}
      </div>
    </header>
  );
}

/** Caminho até aqui. Num caminho comprido, o meio vira reticências. */
function Path({ trail, onTrail }: { trail: Crumb[]; onTrail: (t: Crumb[]) => void }) {
  const steps = [{ name: 'Biblioteca', to: [] as Crumb[] }, ...trail.slice(0, -1).map((c, i) => ({ name: c.name, to: trail.slice(0, i + 1) }))];
  // Mesma regra de placeBack.
  const back = steps[trail.length > 2 ? steps.length - 1 : 0];
  const shown = steps.length > 3 ? [steps[0], null, ...steps.slice(-2)] : steps;
  return (
    <nav className="path" aria-label="Caminho">
      <button className="path-back" onClick={() => onTrail(back.to)} aria-label={`Voltar para ${back.name}`}>
        <Icon name="chevron-left" size={20} />
      </button>
      {shown.map((s, i) => (
        <span key={i} className="path-step">
          {i > 0 && <Icon name="chevron-right" size={13} />}
          {s ? (
            <button className="ellipsis" onClick={() => onTrail(s.to)}>
              {s.name}
            </button>
          ) : (
            <span aria-hidden="true">…</span>
          )}
        </span>
      ))}
    </nav>
  );
}

function Search({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className={value ? 'search filled' : 'search'}>
      <Icon name="search" size={20} />
      <input type="search" placeholder="Buscar" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} enterKeyHint="search" />
    </label>
  );
}

// ---------------------------------------------------------------- Início

type HomeProps = {
  shelf: ShelfContext;
  repo: LibraryRepository;
  roots: RootFolder[];
  recents: FileRef[];
  favorites: FileRef[];
  /** Dá para perguntar ao Drive agora. */
  live: boolean;
  lastSyncAt: number | null;
  onAddFolder: () => void;
  onAll: (view: 'recent' | 'favorites') => void;
  onFolder: (trail: Crumb[]) => void;
  onSettings: () => void;
  onLogout?: () => void;
};

type Found = { folders: Crumb[][]; items: Item[] };

/** Tudo o que o aparelho já conhece: as listas guardadas das pastas, mais recentes e favoritos. */
async function catalogue(repo: LibraryRepository, roots: RootFolder[], known: FileRef[]): Promise<Found> {
  const items = new Map<string, Item>(known.map((f) => [f.id, toItem(f)]));
  const folders: Crumb[][] = [];
  let level: Crumb[][] = roots.map((r) => [r]);
  while (level.length && folders.length < 1000) {
    folders.push(...level);
    const lists = await Promise.all(level.map((trail) => repo.listCached(trail[trail.length - 1].id).catch(() => null)));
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

function Home({ shelf, repo, roots, recents, favorites, live, lastSyncAt, onAddFolder, onAll, onFolder, onSettings, onLogout }: HomeProps) {
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [query, setQuery] = useState('');
  const [all, setAll] = useState<Found | null>(null);
  const searching = query.trim() !== '';

  useEffect(() => {
    if (!searching) return;
    let alive = true;
    void catalogue(repo, roots, [...favorites, ...recents]).then((c) => alive && setAll(c));
    return () => {
      alive = false;
    };
  }, [searching, repo, roots, favorites, recents]);

  const found = useMemo(() => {
    if (!searching || !all) return null;
    const q = fold(query.trim());
    return {
      folders: all.folders.filter((t) => fold(t[t.length - 1].name).includes(q)).slice(0, 12),
      items: all.items.filter((i) => fold(i.entry.name).includes(q)).sort((a, b) => byName(a.entry, b.entry)).slice(0, 60),
    };
  }, [searching, all, query]);

  return (
    <>
      <Header title="Biblioteca">
        {roots.length > 0 && <Search label="Buscar PDF ou pasta" value={query} onChange={setQuery} />}
        <button className="icon-button wide-only" onClick={() => onAll('recent')} aria-label="Recentes">
          <Icon name="clock" size={22} />
        </button>
        <button className="icon-button wide-only" onClick={() => onAll('favorites')} aria-label="Favoritos">
          <Icon name="star" size={22} />
        </button>
        <button className="icon-button" onClick={onAddFolder} aria-label="Adicionar pasta do Drive">
          <Icon name="plus" size={22} />
        </button>
        <button className="icon-button" onClick={(e) => setMenu(anchorOf(e.currentTarget))} aria-label="Menu">
          <Icon name="dots" size={22} />
        </button>
      </Header>
      {menu && (
        <Menu
          anchor={menu}
          onClose={() => setMenu(null)}
          label="Menu"
          items={[
            { label: 'Recentes', icon: 'clock', onSelect: () => onAll('recent') },
            { label: 'Favoritos', icon: 'star', onSelect: () => onAll('favorites') },
            'divider',
            { label: 'Ajustes', icon: 'settings', onSelect: onSettings },
            ...(onLogout ? (['divider', { label: 'Sair da conta', icon: 'exit', onSelect: onLogout }] as const) : []),
          ]}
        />
      )}

      {found && (
        <>
          {found.folders.length + found.items.length === 0 && (
            <p className="empty-line">Nada com esse nome. A busca vale para as pastas que você já abriu neste {DEVICE}.</p>
          )}
          <Folders shelf={shelf} trails={found.folders} onOpen={onFolder} />
          <Pdfs shelf={shelf} items={found.items} />
        </>
      )}

      {!searching &&
        roots.map((root) => (
          <Region key={root.id} shelf={shelf} repo={repo} root={root} only={roots.length === 1} openedAt={recents} live={live} lastSyncAt={lastSyncAt} onFolder={onFolder} />
        ))}

      {roots.length === 0 && (
        <div className="empty">
          <img className="initial" src={initial} alt="" width={112} height={112} />
          <p>Escolha as pastas do Google Drive que quer ler aqui. O app só mostra essas pastas e nunca apaga nada nelas.</p>
          <button className="button primary" onClick={onAddFolder}>
            Adicionar pasta do Drive
          </button>
        </div>
      )}
    </>
  );
}

/** Quando cada pasta do início foi relida do Drive. */
const asked = new Map<string, number>();
const ASK_AGAIN_MS = 60_000;
/** Com várias pastas na tela, cada uma mostra até aqui; o resto fica a um toque. */
const FEW = 8;

type RegionProps = {
  shelf: ShelfContext;
  repo: LibraryRepository;
  root: RootFolder;
  /** É a única pasta do app: mostra tudo o que há nela. */
  only: boolean;
  openedAt: FileRef[];
  live: boolean;
  lastSyncAt: number | null;
  onFolder: (trail: Crumb[]) => void;
};

/** Uma pasta escolhida, com as subpastas (e os PDFs soltos) à vista. */
function Region({ shelf, repo, root, only, openedAt, live, lastSyncAt, onFolder }: RegionProps) {
  const { id } = root;
  const [entries, setEntries] = useState<LibraryEntry[] | null>(() => seen.get(id) ?? null);
  const [menu, setMenu] = useState<Anchor | null>(null);
  const hold = useHold((el) => setMenu(anchorOf(el)));

  // Primeiro o que está guardado; o Drive responde por trás, no máximo uma vez por minuto.
  useEffect(() => {
    let alive = true;
    let fresh = false;
    const show = (list: LibraryEntry[]) => {
      seen.set(id, list);
      if (alive) setEntries(list);
    };
    void repo
      .listCached(id)
      .then((list) => list && !fresh && show(list))
      .catch(() => undefined);
    if (live && Date.now() - (asked.get(id) ?? 0) > ASK_AGAIN_MS) {
      asked.set(id, Date.now());
      repo.list(id).then(
        (list) => {
          fresh = true;
          show(list);
        },
        () => asked.delete(id),
      );
    }
    return () => {
      alive = false;
    };
  }, [repo, id, live, lastSyncAt]);

  const sort = shelf.settings.librarySort;
  const shown = useMemo(() => entries && arrange(entries, sort, openedAt), [entries, sort, openedAt]);
  const folders = shown?.folders ?? [];
  const pdfs = shown?.pdfs ?? [];
  const some = only ? folders : folders.slice(0, FEW);
  const rest = folders.length - some.length;
  const ctx: OpenContext = { rootId: id, path: [root.name] };

  return (
    <section className="region">
      <h2>
        <button className="region-name" {...hold} onClick={() => onFolder([root])}>
          {shelf.settings.folderColors[id] && <FolderMark shelf={shelf} id={id} />}
          <span className="ellipsis">{root.name}</span>
          {shelf.kept.pinnedFolders.has(id) && <Mark state="ready" />}
          <Icon name="chevron-right" size={18} />
        </button>
      </h2>
      {menu && <FolderMenu shelf={shelf} trail={[root]} anchor={menu} onClose={() => setMenu(null)} />}

      {!shown && (live ? <div className="spinner" /> : <p className="empty-line">Ainda não há nada guardado desta pasta. Ela aparece quando o app conectar ao Google.</p>)}
      {shown && folders.length + pdfs.length === 0 && <p className="empty-line">Esta pasta não tem PDFs nem subpastas.</p>}
      <Folders shelf={shelf} trails={some.map((f) => [root, { id: f.id, name: f.name }])} onOpen={onFolder} columns />
      {only ? (
        <Pdfs shelf={shelf} items={pdfs.map((entry) => ({ entry, ctx }))} />
      ) : (
        rest + pdfs.length > 0 && (
          <button className="text-button region-more" onClick={() => onFolder([root])}>
            {[rest && (rest === 1 ? 'Mais 1 pasta' : `Mais ${rest} pastas`), pdfs.length && (pdfs.length === 1 ? '1 PDF solto' : `${pdfs.length} PDFs soltos`)].filter(Boolean).join(' e ')}
          </button>
        )
      )}
    </section>
  );
}

// ---------------------------------------------------------------- Recentes e Favoritos

function Collection({ shelf, title, files, empty, onBack }: { shelf: ShelfContext; title: string; files: FileRef[]; empty: string; onBack: () => void }) {
  return (
    <>
      <Header title={title} above={<Path trail={[{ id: '', name: title }]} onTrail={onBack} />}>
        {files.length > 0 && <ViewToggle settings={shelf.settings} />}
      </Header>
      {files.length === 0 ? <p className="empty-line">{empty}</p> : <Pdfs shelf={shelf} items={files.map(toItem)} />}
    </>
  );
}

function ViewToggle({ settings }: { settings: Settings }) {
  const list = settings.libraryView === 'list';
  return (
    <button className="icon-button" onClick={() => updateSettings({ libraryView: list ? 'grid' : 'list' })} aria-label={list ? 'Ver em grade' : 'Ver em lista'}>
      <Icon name={list ? 'grid' : 'list'} />
    </button>
  );
}

// ---------------------------------------------------------------- Pasta

const SORTS: [Settings['librarySort'], string][] = [
  ['opened', 'Abertos por último'],
  ['modified', 'Alterados por último'],
  ['name', 'Por nome'],
];

/** Subpastas por nome e PDFs na ordem escolhida. */
function arrange(list: LibraryEntry[], sort: Settings['librarySort'], openedAt: FileRef[]) {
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

type FolderProps = {
  shelf: ShelfContext;
  repo: LibraryRepository;
  online: boolean;
  connected: boolean;
  trail: Crumb[];
  openedAt: FileRef[];
  onTrail: (t: Crumb[]) => void;
  onConnect: () => void;
  refreshKey: number;
  lastSyncAt: number | null;
};

function FolderView({ shelf, repo, online, connected, trail, openedAt, onTrail, onConnect, refreshKey, lastSyncAt }: FolderProps) {
  const here = trail[trail.length - 1];
  const [entries, setEntries] = useState<LibraryEntry[] | null>(() => seen.get(here.id) ?? null);
  const [error, setError] = useState<Error | null>(null);
  const [query, setQuery] = useState('');
  const [reload, setReload] = useState(0);
  const [menu, setMenu] = useState<Anchor | null>(null);
  const { settings } = shelf;

  // Primeiro o que está guardado; a lista do Drive chega por trás.
  useEffect(() => {
    let alive = true;
    let fresh = false;
    const show = (list: LibraryEntry[]) => {
      if (!alive) return;
      seen.set(here.id, list);
      setEntries(list);
    };
    void repo
      .listCached(here.id)
      .then((list) => list && !fresh && show(list))
      .catch(() => undefined);
    repo
      .list(here.id)
      .then((list) => {
        fresh = true;
        setError(null);
        show(list);
      })
      .catch((e: Error) => alive && setError(e));
    return () => {
      alive = false;
    };
  }, [repo, here.id, refreshKey, reload, online, connected]);

  // Uma sincronização terminou: relê só a lista guardada (não pede nada ao Drive).
  useEffect(() => {
    if (!lastSyncAt) return;
    let alive = true;
    void repo
      .listCached(here.id)
      .then((list) => alive && list && setEntries(list))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [repo, here.id, lastSyncAt]);

  const shown = useMemo(() => {
    if (!entries) return null;
    const q = fold(query.trim());
    const list = entries.filter((e) => fold(e.name).includes(q));
    return arrange(list, settings.librarySort, openedAt);
  }, [entries, query, settings.librarySort, openedAt]);

  const list = settings.libraryView === 'list';
  const ctx: OpenContext = { rootId: trail[0].id, path: trail.map((c) => c.name) };

  return (
    <>
      <Header title={here.name} above={<Path trail={trail} onTrail={onTrail} />}>
        <Search label="Buscar nesta pasta" value={query} onChange={setQuery} />
        <button className="icon-button" onClick={(e) => setMenu(anchorOf(e.currentTarget))} aria-label="Opções da pasta">
          <Icon name="dots" size={22} />
        </button>
      </Header>

      {!shown && !error && <div className="spinner" />}
      {!shown && error && (
        <div className="empty">
          {!online ? (
            <p>Sem internet. Esta pasta ainda não foi aberta neste {DEVICE}, então não há nada guardado dela.</p>
          ) : error instanceof AuthError ? (
            <>
              <p>Para ver esta pasta, conecte sua conta Google.</p>
              <button className="button primary" onClick={onConnect}>
                Conectar ao Google
              </button>
            </>
          ) : (
            <>
              <p>Não deu para ler esta pasta do Drive. {error.message}</p>
              <button className="button" onClick={() => setReload((n) => n + 1)}>
                Tentar de novo
              </button>
            </>
          )}
        </div>
      )}
      {shown && (
        <>
          {shown.folders.length + shown.pdfs.length === 0 && (
            <p className="empty-line">{query ? 'Nada com esse nome nesta pasta.' : 'Esta pasta não tem PDFs nem subpastas.'}</p>
          )}
          <Folders shelf={shelf} trails={shown.folders.map((f) => [...trail, { id: f.id, name: f.name }])} onOpen={onTrail} />
          <Pdfs shelf={shelf} items={shown.pdfs.map((entry) => ({ entry, ctx }))} />
        </>
      )}

      {menu && (
        <FolderMenu
          shelf={shelf}
          trail={trail}
          anchor={menu}
          onClose={() => setMenu(null)}
          more={[
            'divider',
            ...SORTS.map(([id, label]) => ({ label, icon: 'sort', checked: settings.librarySort === id, onSelect: () => updateSettings({ librarySort: id }) })),
            'divider',
            { label: list ? 'Ver em grade' : 'Ver em lista', icon: list ? 'grid' : 'list', onSelect: () => updateSettings({ libraryView: list ? 'grid' : 'list' }) },
            { label: 'Atualizar', icon: 'refresh', onSelect: () => setReload((n) => n + 1) },
          ]}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------- Peças

/** O que todas as capas e pastas precisam saber. */
type ShelfContext = {
  repo: LibraryRepository;
  views: Record<string, ViewState>;
  favoriteIds: Set<string>;
  pendingIds: Set<string>;
  settings: Settings;
  kept: OfflineSnapshot;
  offline: OfflineLibrary;
  canOpen: (id: string) => boolean;
  open: (item: Item) => void;
  toggleFavorite: (item: Item) => void;
  removeRoot: (id: string) => void;
};

type Items = (MenuItem | 'divider')[];

function folderItems({ offline, kept, removeRoot }: ShelfContext, trail: Crumb[]): Items {
  const here = trail[trail.length - 1];
  const items: Items = [];
  if (trail.slice(0, -1).some((c) => kept.pinnedFolders.has(c.id)))
    items.push({ label: 'Guardada com a pasta de cima', icon: 'on-device', disabled: true, onSelect: () => undefined });
  else if (kept.pinnedFolders.has(here.id)) items.push({ label: `Não manter no ${DEVICE}`, icon: 'close', onSelect: () => void offline.unpinFolder(here.id) });
  else items.push({ label: `Manter no ${DEVICE}`, icon: 'on-device', onSelect: () => void offline.pinFolder(here) });
  if (trail.length === 1) items.push('divider', { label: 'Tirar do app', icon: 'minus', danger: true, onSelect: () => removeRoot(here.id) });
  return items;
}

/** Desenho da pasta, na cor escolhida para ela. */
function FolderMark({ shelf, id }: { shelf: ShelfContext; id: string }) {
  const color = shelf.settings.folderColors[id];
  return (
    <span className={color ? 'folder-mark on' : 'folder-mark'} style={{ color }}>
      <Icon name="folder" size={24} />
    </span>
  );
}

/** Opções da pasta, com as cores em cima. Tocar na cor atual a tira. */
function FolderMenu({ shelf, trail, anchor, onClose, more = [] }: { shelf: ShelfContext; trail: Crumb[]; anchor: Anchor; onClose: () => void; more?: Items }) {
  const { id } = trail[trail.length - 1];
  const now = shelf.settings.folderColors[id];
  const paint = (color: string) => {
    updateSettings(({ folderColors: { [id]: old, ...rest } }) => ({ folderColors: old === color ? rest : { ...rest, [id]: color } }));
    onClose();
  };
  return (
    <Menu anchor={anchor} onClose={onClose} label="Opções da pasta" items={[...folderItems(shelf, trail), ...more]}>
      <div className="folder-colors" role="group" aria-label="Cor da pasta">
        {FOLDER_PALETTE.map(([color, name]) => (
          <button key={color} className={now === color ? 'swatch on' : 'swatch'} style={{ '--swatch': color } as CSSProperties} onClick={() => paint(color)} aria-label={name} aria-pressed={now === color} />
        ))}
      </div>
      <div className="menu-divider" />
    </Menu>
  );
}

/** Quantos itens cada pasta tem, pelas listas já guardadas no aparelho (nada é pedido ao Drive). */
const counts = new Map<string, string>();

function countOf(list: LibraryEntry[]): string {
  const pdfs = list.filter((e) => e.kind === 'pdf').length;
  const folders = list.length - pdfs;
  const parts = [];
  if (folders) parts.push(folders === 1 ? '1 pasta' : `${folders} pastas`);
  if (pdfs) parts.push(pdfs === 1 ? '1 PDF' : `${pdfs} PDFs`);
  return parts.join(' e ') || 'Vazia';
}

function useCounts(repo: LibraryRepository, ids: string) {
  const [, redraw] = useState(0);
  useEffect(() => {
    let alive = true;
    void Promise.all(
      ids.split(' ').map(async (id) => {
        const list = await repo.listCached(id).catch(() => null);
        const text = list ? countOf(list) : undefined;
        if (!text || counts.get(id) === text) return false;
        counts.set(id, text);
        return true;
      }),
    ).then((changed) => alive && changed.includes(true) && redraw((n) => n + 1));
    return () => {
      alive = false;
    };
  }, [repo, ids]);
}

/** Pastas em linhas largas. As opções ficam no toque longo e dentro da pasta. */
function Folders({ shelf, trails, onOpen, columns }: { shelf: ShelfContext; trails: Crumb[][]; onOpen: (trail: Crumb[]) => void; columns?: boolean }) {
  const [menu, setMenu] = useState<{ anchor: Anchor; trail: Crumb[] } | null>(null);
  useCounts(shelf.repo, trails.map((t) => t[t.length - 1].id).join(' '));
  if (!trails.length) return null;
  return (
    <ul className={columns ? 'folders columns' : 'folders'}>
      {trails.map((trail) => (
        <FolderRow key={trail[trail.length - 1].id} shelf={shelf} trail={trail} onOpen={onOpen} onMenu={(anchor) => setMenu({ anchor, trail })} />
      ))}
      {menu && <FolderMenu shelf={shelf} trail={menu.trail} anchor={menu.anchor} onClose={() => setMenu(null)} />}
    </ul>
  );
}

type FolderRowProps = { shelf: ShelfContext; trail: Crumb[]; onOpen: (trail: Crumb[]) => void; onMenu: (a: Anchor) => void };

function FolderRow({ shelf, trail, onOpen, onMenu }: FolderRowProps) {
  const f = trail[trail.length - 1];
  const hold = useHold((el) => onMenu(anchorOf(el)));
  return (
    <li>
      <button className="folder-row" {...hold} onClick={() => onOpen(trail)}>
        <FolderMark shelf={shelf} id={f.id} />
        <span className="folder-name">{f.name}</span>
        {shelf.kept.pinnedFolders.has(f.id) && <Mark state="ready" />}
        <span className="folder-count">{counts.get(f.id)}</span>
        <Icon name="chevron-right" size={16} />
      </button>
    </li>
  );
}

function Pdfs({ shelf, items }: { shelf: ShelfContext; items: Item[] }) {
  if (!items.length) return null;
  const list = shelf.settings.libraryView === 'list';
  return (
    <div className={list ? 'rows' : 'shelf'}>
      {items.map((item) => (
        <PdfItem key={item.entry.id} shelf={shelf} item={item} list={list} />
      ))}
    </div>
  );
}

/** Marca pequena: já está no aparelho, ou está chegando. */
function Mark({ state }: { state: OfflineFileState }) {
  if (state === 'none') return null;
  return (
    <span className={state === 'ready' ? 'mark ready' : 'mark'} role="img" aria-label={state === 'ready' ? `Guardado no ${DEVICE}` : 'Baixando'}>
      <Icon name={state === 'ready' ? 'on-device' : 'download'} size={15} />
    </span>
  );
}

function PdfItem({ shelf, item, list }: { shelf: ShelfContext; item: Item; list?: boolean }) {
  const { entry, ctx } = item;
  const { kept, offline } = shelf;
  const [menu, setMenu] = useState<Anchor | null>(null);
  const name = bare(entry.name);
  const view = shelf.views[entry.id];
  const fav = shelf.favoriteIds.has(entry.id);
  const state = fileState(entry.id, kept);

  const meta =
    state === 'downloading'
      ? 'Baixando'
      : shelf.pendingIds.has(entry.id)
        ? 'Para enviar'
        : view?.pageCount
          ? `Página ${view.page + 1} de ${view.pageCount}`
          : `Alterado ${when(entry.modifiedTime)}`;

  const items: Items = [{ label: fav ? 'Tirar dos favoritos' : 'Favoritar', icon: 'star', onSelect: () => shelf.toggleFavorite(item) }];
  const byFolder = kept.pinnedFolders.has(entry.parentId) || (!!ctx.rootId && kept.pinnedFolders.has(ctx.rootId));
  if (kept.pinnedFiles.has(entry.id)) items.push({ label: `Não manter no ${DEVICE}`, icon: 'close', onSelect: () => void offline.unpinFile(entry.id) });
  else if (byFolder) items.push({ label: 'Guardado com a pasta', icon: 'on-device', disabled: true, onSelect: () => undefined });
  else items.push({ label: `Manter no ${DEVICE}`, icon: 'on-device', onSelect: () => void offline.pinFile({ id: entry.id, name: entry.name }) });

  return (
    <div className={`${list ? 'pdf-row' : 'pdf-card'}${shelf.canOpen(entry.id) ? '' : ' away'}`}>
      <button className="pdf-open" onClick={() => shelf.open(item)}>
        <span className="cover">
          <Cover repo={shelf.repo} entry={entry} name={name} />
        </span>
        <span className="caption">
          <span className="pdf-name">{name}</span>
          <span className="pdf-meta">
            {fav && (
              <span className="mark fav" role="img" aria-label="Favorito">
                <Icon name="star" size={14} fill />
              </span>
            )}
            <Mark state={state} />
            <span className="ellipsis">{meta}</span>
          </span>
        </span>
      </button>
      <button className="more-button" onClick={(e) => setMenu(anchorOf(e.currentTarget))} aria-label={`Opções de ${name}`}>
        <Icon name="dots" size={18} />
      </button>
      {menu && <Menu anchor={menu} onClose={() => setMenu(null)} items={items} label={`Opções de ${name}`} />}
    </div>
  );
}

/**
 * A capa é a primeira página: a guardada no aparelho, ou a do Drive (cujo endereço
 * expira). Sem nenhuma das duas, uma folha de rosto com o título.
 */
function Cover({ repo, entry, name }: { repo: LibraryRepository; entry: PdfEntry; name: string }) {
  const { id } = entry;
  const [saved, setSaved] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void repo.thumb({ id }).then((url) => alive && setSaved(url));
    return () => {
      alive = false;
    };
  }, [repo, id]);

  const src = saved ?? entry.thumbnailLink;
  if (!src || failed === src) return <span className="title-page">{name}</span>;
  return <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(src)} />;
}
