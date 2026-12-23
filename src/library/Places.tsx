/** Os lugares da biblioteca: início, uma pasta, Recentes e Favoritos. */
import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { AuthError } from '../auth/googleAuth';
import type { LibraryEntry } from '../repo/libraryRepository';
import { updateSettings, type Settings } from '../settings/settings';
import type { FileRef, RootFolder } from '../storage/localStore';
import { Icon } from '../ui/Icon';
import { anchorOf, Menu, type Anchor, type MenuItem } from '../ui/Popover';
import initial from '../ui/acanto.svg';
import { useHold } from '../ui/useHold';
import { DEVICE } from '../ui/useSync';
import { FolderGlyph, FolderMenu, Folders } from './Folders';
import { useFolder } from './lists';
import { arrange, byName, catalogue, fold, last, soft, toItem, type Crumb, type OpenContext } from './model';
import { FolderMark, KeepLine } from './Keep';
import { Pdfs } from './Pdfs';
import type { ShelfContext } from './shelf';

// ---------------------------------------------------------------- Cabeçalho

function Header({ shelf, title, above, below, children }: { shelf: ShelfContext; title: string; above?: ReactNode; below?: ReactNode; children?: ReactNode }) {
  const opener = shelf.openSidebar && (
    <button className="icon-button side-opener" onClick={shelf.openSidebar} aria-label="Abrir a barra lateral">
      <Icon name="panel" size={22} />
    </button>
  );
  return (
    <header className="lib-header">
      {above && (
        <div className="lib-above">
          {opener}
          {above}
        </div>
      )}
      <div className="lib-bar">
        {!above && opener}
        <h1>{soft(title)}</h1>
        {children && <div className="lib-actions">{children}</div>}
      </div>
      {below}
    </header>
  );
}

/** Caminho até aqui. Num caminho comprido, o meio vira reticências. */
function Path({ trail, onTrail, single }: { trail: Crumb[]; onTrail: (t: Crumb[]) => void; single?: boolean }) {
  const all = [{ name: 'Início', to: [] as Crumb[] }, ...trail.slice(0, -1).map((c, i) => ({ name: c.name, to: trail.slice(0, i + 1) }))];
  // Com uma pasta só no app, ela é o próprio início.
  const steps = single ? all.filter((_, i) => i !== 1) : all;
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

/** Tudo o que se pode acrescentar. here: onde uma pasta nova nasceria. */
function NewButton({ shelf, here }: { shelf: ShelfContext; here?: Crumb[] }) {
  const [menu, setMenu] = useState<Anchor | null>(null);
  const add: MenuItem = { label: 'Adicionar pasta do Drive', icon: 'cloud', onSelect: shelf.addFromDrive };
  return (
    <>
      <button className="button new-button" onClick={(e) => setMenu(anchorOf(e.currentTarget))} aria-label="Novo">
        <Icon name="plus" size={20} />
        <span className="wide-only">Novo</span>
      </button>
      {menu && (
        <Menu
          anchor={menu}
          onClose={() => setMenu(null)}
          label="Novo"
          items={here
              ? [
                  { label: 'Novo caderno', icon: 'notebook', onSelect: () => shelf.ask({ kind: 'notebook', parent: here }) },
                  { label: 'Nova pasta', icon: 'folder-plus', onSelect: () => shelf.ask({ kind: 'new', parent: here }) },
                  add,
                ]
              : [add]}
        />
      )}
    </>
  );
}

const SORTS: [Settings['librarySort'], string][] = [
  ['opened', 'Abertos por último'],
  ['modified', 'Alterados por último'],
  ['name', 'Por nome'],
];

function viewItems({ libraryView, librarySort }: Settings): (MenuItem | 'divider')[] {
  const list = libraryView === 'list';
  return [
    'divider',
    ...SORTS.map(([id, label]) => ({ label, icon: 'sort', checked: librarySort === id, onSelect: () => updateSettings({ librarySort: id }) })),
    'divider',
    { label: list ? 'Ver em grade' : 'Ver em lista', icon: list ? 'grid' : 'list', onSelect: () => updateSettings({ libraryView: list ? 'grid' : 'list' }) },
  ];
}

// ---------------------------------------------------------------- Início

type HomeProps = {
  shelf: ShelfContext;
  roots: RootFolder[];
  recents: FileRef[];
  favorites: FileRef[];
  live: boolean;
  lastSyncAt: number | null;
  onFolder: (trail: Crumb[]) => void;
  onSettings: () => void;
  onLogout?: () => void;
};

export function Home({ shelf, roots, recents, favorites, live, lastSyncAt, onFolder, onSettings, onLogout }: HomeProps) {
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [query, setQuery] = useState('');
  const [all, setAll] = useState<Awaited<ReturnType<typeof catalogue>> | null>(null);
  const searching = query.trim() !== '';
  const { repo } = shelf;
  const single = roots.length === 1 ? roots[0] : null;

  useEffect(() => {
    if (!searching) return;
    let alive = true;
    void catalogue((id) => repo.listCached(id), roots, [...favorites, ...recents]).then((c) => alive && setAll(c));
    return () => {
      alive = false;
    };
  }, [searching, repo, roots, favorites, recents]);

  const found = useMemo(() => {
    if (!searching || !all) return null;
    const q = fold(query.trim());
    return {
      folders: all.folders.filter((t) => fold(last(t).name).includes(q)).slice(0, 12),
      items: all.items.filter((i) => fold(i.entry.name).includes(q)).sort((a, b) => byName(a.entry, b.entry)).slice(0, 60),
    };
  }, [searching, all, query]);

  const appItems: (MenuItem | 'divider')[] = [
    'divider',
    ...(roots.length ? [{ label: 'Sincronizar agora', icon: 'refresh', onSelect: shelf.syncNow }] : []),
    { label: 'Ajustes', icon: 'settings', onSelect: onSettings },
    ...(onLogout ? [{ label: 'Sair da conta', icon: 'exit', onSelect: onLogout }] : []),
  ];

  return (
    <>
      <Header shelf={shelf} title={single?.name ?? (roots.length ? 'Início' : 'Acanto')} below={single && <KeepLine shelf={shelf} trail={[single]} />}>
        {roots.length > 0 && <Search label="Buscar PDF ou pasta" value={query} onChange={setQuery} />}
        {roots.length > 0 && <NewButton shelf={shelf} here={single ? [single] : undefined} />}
        <button className="icon-button" onClick={(e) => setMenu(anchorOf(e.currentTarget))} aria-label="Menu">
          <Icon name="dots" size={22} />
        </button>
      </Header>
      {menu &&
        (single ? (
          <FolderMenu shelf={shelf} trail={[single]} anchor={menu} onClose={() => setMenu(null)} more={[...viewItems(shelf.settings), ...appItems]} />
        ) : (
          <Menu anchor={menu} onClose={() => setMenu(null)} label="Menu" items={[...viewItems(shelf.settings).slice(1), ...appItems]} />
        ))}

      {found && (
        <>
          {found.folders.length + found.items.length === 0 && (
            <p className="empty-line">Nada com esse nome. A busca vale para as pastas que você já abriu neste {DEVICE}.</p>
          )}
          <Folders shelf={shelf} trails={found.folders} onOpen={onFolder} />
          <Pdfs shelf={shelf} items={found.items} />
        </>
      )}

      {!searching && roots.map((root) => <Region key={root.id} shelf={shelf} root={root} only={!!single} openedAt={recents} live={live} lastSyncAt={lastSyncAt} onFolder={onFolder} />)}

      {roots.length === 0 && (
        <div className="empty">
          <img className="initial" src={initial} alt="" width={112} height={112} />
          <p>Escolha as pastas do Google Drive que quer ler aqui. O app só mostra essas pastas e nunca apaga nada nelas.</p>
          <button className="button primary" onClick={shelf.addFromDrive}>
            Adicionar pasta do Drive
          </button>
        </div>
      )}
    </>
  );
}

/** Com várias pastas na tela, cada uma mostra até aqui; o resto fica a um toque. */
const FEW = 8;

type RegionProps = {
  shelf: ShelfContext;
  root: RootFolder;
  /** É a única pasta do app: mostra tudo o que há nela, sem repetir o nome. */
  only: boolean;
  openedAt: FileRef[];
  live: boolean;
  lastSyncAt: number | null;
  onFolder: (trail: Crumb[]) => void;
};

/** Uma pasta escolhida, com as subpastas (e os PDFs soltos) à vista. */
function Region({ shelf, root, only, openedAt, live, lastSyncAt, onFolder }: RegionProps) {
  const { id } = root;
  const { list } = useFolder(shelf.repo, id, { live, tick: lastSyncAt });
  const [menu, setMenu] = useState<Anchor | null>(null);
  const hold = useHold((el) => setMenu(anchorOf(el)));

  const sort = shelf.settings.librarySort;
  const shown = useMemo(() => list && arrange(list, sort, openedAt), [list, sort, openedAt]);
  const folders = shown?.folders ?? [];
  const pdfs = shown?.pdfs ?? [];
  const some = only ? folders : folders.slice(0, FEW);
  const rest = folders.length - some.length;
  const ctx: OpenContext = { rootId: id, path: [root.name] };

  return (
    <section className="region">
      {!only && (
        <div className="region-top">
          <h2>
            <button className="region-name" {...hold} onClick={() => onFolder([root])}>
              <FolderGlyph shelf={shelf} id={id} size={26} />
              <span className="ellipsis">{root.name}</span>
              <FolderMark shelf={shelf} id={id} />
              <Icon name="chevron-right" size={18} />
            </button>
          </h2>
          <button className="more-button" onClick={(e) => setMenu(anchorOf(e.currentTarget))} aria-label={`Opções de ${root.name}`}>
            <Icon name="dots" size={18} />
          </button>
        </div>
      )}
      {menu && <FolderMenu shelf={shelf} trail={[root]} anchor={menu} onClose={() => setMenu(null)} />}

      {!shown && (live ? <div className="spinner" /> : <p className="empty-line">Ainda não há nada guardado desta pasta. Ela aparece quando o app conectar ao Google.</p>)}
      {shown && folders.length + pdfs.length === 0 && <Nothing />}
      <Folders shelf={shelf} trails={some.map((f) => [root, { id: f.id, name: f.name }])} onOpen={onFolder} />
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

const Nothing = () => <p className="empty-line">Nenhum PDF aqui ainda. Toque em “Novo” para criar um caderno ou uma pasta, ou ponha PDFs nela pelo Google Drive.</p>;

// ---------------------------------------------------------------- Recentes e Favoritos

export function Collection({ shelf, title, files, empty, onBack }: { shelf: ShelfContext; title: string; files: FileRef[]; empty: string; onBack: () => void }) {
  const list = shelf.settings.libraryView === 'list';
  return (
    <>
      <Header shelf={shelf} title={title} above={<Path trail={[{ id: '', name: title }]} onTrail={onBack} />}>
        {files.length > 0 && (
          <button className="icon-button" onClick={() => updateSettings({ libraryView: list ? 'grid' : 'list' })} aria-label={list ? 'Ver em grade' : 'Ver em lista'}>
            <Icon name={list ? 'grid' : 'list'} />
          </button>
        )}
      </Header>
      {files.length === 0 ? <p className="empty-line">{empty}</p> : <Pdfs shelf={shelf} items={files.map(toItem)} />}
    </>
  );
}

// ---------------------------------------------------------------- Pasta

type FolderProps = {
  shelf: ShelfContext;
  online: boolean;
  connected: boolean;
  /** A pasta escolhida é a única do app. */
  single: boolean;
  trail: Crumb[];
  openedAt: FileRef[];
  onTrail: (t: Crumb[]) => void;
  onConnect: () => void;
  refreshKey: number;
  lastSyncAt: number | null;
};

export function FolderView({ shelf, online, connected, single, trail, openedAt, onTrail, onConnect, refreshKey, lastSyncAt }: FolderProps) {
  const here = last(trail);
  const [query, setQuery] = useState('');
  const [reload, setReload] = useState(0);
  const [menu, setMenu] = useState<Anchor | null>(null);
  const { settings } = shelf;
  const live = online && connected;
  const { list, error } = useFolder(shelf.repo, here.id, { live, tick: lastSyncAt, ask: `${refreshKey} ${reload} ${live}` });

  const shown = useMemo(() => {
    if (!list) return null;
    const q = fold(query.trim());
    return arrange(list.filter((e: LibraryEntry) => fold(e.name).includes(q)), settings.librarySort, openedAt);
  }, [list, query, settings.librarySort, openedAt]);
  const ctx: OpenContext = { rootId: trail[0].id, path: trail.map((c) => c.name) };

  return (
    <>
      <Header shelf={shelf} title={here.name} above={<Path trail={trail} onTrail={onTrail} single={single} />} below={<KeepLine shelf={shelf} trail={trail} />}>
        <Search label="Buscar nesta pasta" value={query} onChange={setQuery} />
        <NewButton shelf={shelf} here={trail} />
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
          {shown.folders.length + shown.pdfs.length === 0 && (query ? <p className="empty-line">Nada com esse nome nesta pasta.</p> : <Nothing />)}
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
          more={[...viewItems(settings), {
              label: 'Sincronizar agora',
              icon: 'refresh',
              onSelect: () => {
                shelf.syncNow();
                if (live) setReload((n) => n + 1);
              },
            }]}
        />
      )}
    </>
  );
}
