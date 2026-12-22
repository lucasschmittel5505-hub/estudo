/**
 * Biblioteca: à esquerda a margem ornamentada e a navegação; à direita, o lugar escolhido.
 * Tudo aparece na hora com o que está guardado no aparelho e se atualiza por trás.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import { AuthError } from '../auth/googleAuth';
import type { LibraryEntry, LibraryRepository } from '../repo/libraryRepository';
import type { Services } from '../services';
import { updateSettings, useSettings, type Settings } from '../settings/settings';
import type { FileRef, PendingSave, RootFolder, ViewState } from '../storage/localStore';
import { addFolderBack, removeFolder } from '../sync/folders';
import type { OfflineFileState, OfflineLibrary, OfflineSnapshot } from '../sync/contracts';
import { Icon } from '../ui/Icon';
import { anchorOf, Menu, type Anchor, type MenuItem } from '../ui/Popover';
import { TopStrip } from '../ui/Sheet';
import { SyncLine } from '../ui/SyncLine';
import { canOpen, DEVICE, fileState, useOffline, useSyncState } from '../ui/useSync';
import { FolderPicker } from './FolderPicker';

export type Crumb = { id: string; name: string };
export type Place = { view: 'home' } | { view: 'recent' } | { view: 'favorites' } | { view: 'folder'; trail: Crumb[] };
export type PdfEntry = Extract<LibraryEntry, { kind: 'pdf' }>;
export type OpenContext = { rootId?: string; path: string[] };

type Props = {
  services: Services;
  place: Place;
  onPlace: (p: Place) => void;
  onOpen: (entry: PdfEntry, ctx: OpenContext) => void;
  onSettings: () => void;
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

const bare = (name: string) => name.replace(/\.pdf$/i, '');
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true });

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

const toItem = (f: FileRef): Item => ({
  entry: { kind: 'pdf', id: f.id, name: f.name, parentId: f.parentId, modifiedTime: f.modifiedTime, size: f.size, thumbnailLink: f.thumbnailLink },
  ctx: { rootId: f.rootId, path: f.path ?? [] },
});

/** Pastas já vistas nesta sessão: voltar a elas é instantâneo. */
const seen = new Map<string, LibraryEntry[]>();

// ---------------------------------------------------------------- Tela

export function LibraryScreen(props: Props) {
  const { services, place, onPlace, onOpen, onSettings, refreshKey, notice, onDismissNotice } = props;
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
  const [drawer, setDrawer] = useState(false);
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
  const go = (p: Place) => {
    setDrawer(false);
    onPlace(p);
  };

  const addRoot = async (f: RootFolder) => {
    await repo.addRoot(f);
    setPicking(false);
    await reload();
    go({ view: 'folder', trail: [f] });
  };

  const removeRoot = async (id: string) => {
    const refused = await removeFolder(services, id);
    await reload();
    if (refused) setToast(refused);
    else go({ view: 'home' });
  };

  const addBack = async (p: PendingSave) => {
    setToast(await addFolderBack(services, p));
    await reload();
  };

  const addFolder = () => {
    setDrawer(false);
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

  const current = place.view === 'folder' ? place.trail[0]?.id : place.view;
  const syncLine = (
    <SyncLine
      state={state}
      failed={pending.filter((p) => p.status === 'error')}
      onSync={() => void sync.syncNow().then(reload)}
      onConnect={connect}
      onAddBack={(p) => void addBack(p)}
    />
  );

  return (
    <div className={drawer ? 'library drawer-open' : 'library'}>
      <TopStrip dim={drawer} />
      <div className="willow" aria-hidden="true" />

      <aside className="sidebar" aria-label="Navegação">
        <p className="brand">Margem</p>
        <nav>
          <SideItem icon="home" label="Início" active={current === 'home' || current === 'recent'} onClick={() => go({ view: 'home' })} />
          <SideItem icon="star" label="Favoritos" active={current === 'favorites'} onClick={() => go({ view: 'favorites' })} />
        </nav>
        <nav aria-label="Pastas">
          {roots?.map((r) => (
            <SideItem key={r.id} icon="folder" label={r.name} active={current === r.id} onClick={() => go({ view: 'folder', trail: [r] })} />
          ))}
          <SideItem icon="plus" label="Adicionar pasta" onClick={addFolder} />
        </nav>
        <div className="side-bottom">
          {syncLine}
          <SideItem
            icon="settings"
            label="Ajustes"
            onClick={() => {
              setDrawer(false);
              onSettings();
            }}
          />
        </div>
      </aside>
      <div className="drawer-scrim" onClick={() => setDrawer(false)} />

      <main className="library-main">
        <div className="compact-bar">
          <button className="icon-button" onClick={() => setDrawer(true)} aria-label="Abrir menu">
            <Icon name="menu" size={22} />
          </button>
          {syncLine}
        </div>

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
            onAddFolder={addFolder}
            onAllRecents={() => go({ view: 'recent' })}
            onFolder={(trail) => go({ view: 'folder', trail })}
          />
        )}
        {place.view === 'recent' && (
          <Collection shelf={shelf} title="Recentes" files={recents} empty="Os PDFs que você abrir aparecem aqui." onBack={() => go({ view: 'home' })} />
        )}
        {place.view === 'favorites' && (
          <Collection shelf={shelf} title="Favoritos" files={favorites} empty="Para guardar um PDF aqui, toque em ⋯ ao lado do nome dele e escolha “Favoritar”." />
        )}
        {place.view === 'folder' && (
          <FolderView
            key={place.trail.map((c) => c.id).join('/')}
            shelf={shelf}
            repo={repo}
            online={state.online}
            connected={state.connected}
            trail={place.trail}
            openedAt={recents}
            onTrail={(trail) => (trail.length ? onPlace({ view: 'folder', trail }) : go({ view: 'home' }))}
            onConnect={connect}
            refreshKey={refreshKey}
            lastSyncAt={state.lastSyncAt}
          />
        )}
      </main>

      {toast && (
        <div className="toast" role="status" onClick={() => setToast(null)}>
          {toast}
        </div>
      )}
      {picking && <FolderPicker repo={repo} onPick={(f) => void addRoot(f)} onClose={() => setPicking(false)} />}
    </div>
  );
}

function SideItem({ icon, label, active, onClick }: { icon: string; label: string; active?: boolean; onClick: () => void }) {
  return (
    <button className="side-item" onClick={onClick} aria-current={active ? 'page' : undefined}>
      <Icon name={icon} />
      <span className="ellipsis">{label}</span>
    </button>
  );
}

function Header({ title, onBack, backLabel, children }: { title: string; onBack?: () => void; backLabel?: string; children?: ReactNode }) {
  return (
    <header className="lib-header">
      <div className="lib-title">
        {onBack && (
          <button className="back-link" onClick={onBack}>
            <Icon name="chevron-left" size={18} />
            {backLabel}
          </button>
        )}
        <h1>{title}</h1>
      </div>
      {children && <div className="lib-actions">{children}</div>}
    </header>
  );
}

function Search({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="search">
      <Icon name="search" size={18} />
      <input type="search" placeholder={label} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} enterKeyHint="search" />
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
  onAddFolder: () => void;
  onAllRecents: () => void;
  onFolder: (trail: Crumb[]) => void;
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

function Home({ shelf, repo, roots, recents, favorites, onAddFolder, onAllRecents, onFolder }: HomeProps) {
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
      <Header title="Biblioteca">{roots.length > 0 && <Search label="Buscar PDF ou pasta" value={query} onChange={setQuery} />}</Header>

      {found && (
        <>
          {found.folders.length + found.items.length === 0 && (
            <p className="empty-line">Nada com esse nome. A busca vale para as pastas que você já abriu neste {DEVICE}.</p>
          )}
          <Folders shelf={shelf} trails={found.folders} onOpen={onFolder} />
          <Pdfs shelf={shelf} items={found.items} />
        </>
      )}

      {!searching && recents.length > 0 && (
        <section>
          <div className="section-head">
            <h2>Recentes</h2>
            {recents.length > 6 && (
              <button className="text-button" onClick={onAllRecents}>
                Ver todos
              </button>
            )}
          </div>
          <div className="shelf one-row">
            {recents.slice(0, 10).map((f) => (
              <PdfItem key={f.id} shelf={shelf} item={toItem(f)} />
            ))}
          </div>
        </section>
      )}

      {!searching && roots.length > 0 && (
        <section>
          <div className="section-head">
            <h2>Pastas</h2>
          </div>
          <Folders shelf={shelf} trails={roots.map((r) => [r])} onOpen={onFolder} />
        </section>
      )}

      {roots.length === 0 && (
        <div className="empty">
          <p>Escolha as pastas do Google Drive que quer ler aqui. O app só mostra essas pastas e nunca apaga nada nelas.</p>
          <button className="button primary" onClick={onAddFolder}>
            Adicionar pasta do Drive
          </button>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Recentes e Favoritos

function Collection({ shelf, title, files, empty, onBack }: { shelf: ShelfContext; title: string; files: FileRef[]; empty: string; onBack?: () => void }) {
  return (
    <>
      <Header title={title} onBack={onBack} backLabel="Biblioteca">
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

const SORT_NAMES: Record<Settings['librarySort'], string> = {
  opened: 'Último aberto',
  modified: 'Última alteração',
  name: 'Nome',
};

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
  const [sortMenu, setSortMenu] = useState<Anchor | null>(null);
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
    const folders = list.filter((e) => e.kind === 'folder').sort(byName);
    const opened = new Map(openedAt.map((r) => [r.id, r.openedAt ?? 0]));
    const pdfs = list
      .filter((e): e is PdfEntry => e.kind === 'pdf')
      .sort((a, b) => {
        if (settings.librarySort === 'modified') return b.modifiedTime.localeCompare(a.modifiedTime);
        if (settings.librarySort === 'opened') return (opened.get(b.id) ?? 0) - (opened.get(a.id) ?? 0) || byName(a, b);
        return byName(a, b);
      });
    return { folders, pdfs };
  }, [entries, query, settings.librarySort, openedAt]);

  const ctx: OpenContext = { rootId: trail[0].id, path: trail.map((c) => c.name) };
  const parent = trail[trail.length - 2];

  return (
    <>
      <Header title={here.name} onBack={() => onTrail(trail.slice(0, -1))} backLabel={parent?.name ?? 'Biblioteca'}>
        <Search label="Buscar nesta pasta" value={query} onChange={setQuery} />
        <button className="icon-button" onClick={(e) => setSortMenu(anchorOf(e.currentTarget))} aria-label={`Ordenar. Agora: ${SORT_NAMES[settings.librarySort]}`}>
          <Icon name="sort" />
        </button>
        <ViewToggle settings={settings} />
        <button className="icon-button" onClick={(e) => setMenu(anchorOf(e.currentTarget))} aria-label="Opções da pasta">
          <Icon name="dots" />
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
        <Menu
          anchor={menu}
          onClose={() => setMenu(null)}
          label="Opções da pasta"
          items={[{ label: 'Atualizar', icon: 'refresh', onSelect: () => setReload((n) => n + 1) }, ...folderItems(shelf, trail)]}
        />
      )}
      {sortMenu && (
        <Menu
          anchor={sortMenu}
          onClose={() => setSortMenu(null)}
          label="Ordenar"
          items={(Object.keys(SORT_NAMES) as Settings['librarySort'][]).map((k) => ({
            label: SORT_NAMES[k],
            checked: settings.librarySort === k,
            onSelect: () => updateSettings({ librarySort: k }),
          }))}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------- Peças

/** O que todas as capas e lombadas precisam saber. */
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

/** Tecidos de encadernação, escolhidos pelo nome da pasta para ela ter sempre a mesma cor. */
const CLOTHS = 4;
const clothOf = (id: string) => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % CLOTHS;

/** Pastas: lombadas de livros deitados. */
function Folders({ shelf, trails, onOpen }: { shelf: ShelfContext; trails: Crumb[][]; onOpen: (trail: Crumb[]) => void }) {
  const [menu, setMenu] = useState<{ anchor: Anchor; trail: Crumb[] } | null>(null);
  if (!trails.length) return null;
  return (
    <div className="spines">
      {trails.map((trail) => {
        const f = trail[trail.length - 1];
        return (
          <div key={f.id} className={`spine cloth-${clothOf(f.id)}`}>
            <button className="spine-name" onClick={() => onOpen(trail)}>
              <span>{f.name}</span>
              {shelf.kept.pinnedFolders.has(f.id) && <Mark state="ready" />}
            </button>
            <button className="spine-more" onClick={(e) => setMenu({ anchor: anchorOf(e.currentTarget), trail })} aria-label={`Opções de ${f.name}`}>
              <Icon name="dots" size={18} />
            </button>
          </div>
        );
      })}
      {menu && <Menu anchor={menu.anchor} onClose={() => setMenu(null)} items={folderItems(shelf, menu.trail)} label="Opções da pasta" />}
    </div>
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
