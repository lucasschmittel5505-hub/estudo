/**
 * Biblioteca: lateral com Início, Recentes, Favoritos e as pastas do Drive escolhidas;
 * à direita, o conteúdo do lugar escolhido.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';

import { AuthError } from '../auth/googleAuth';
import type { LibraryEntry } from '../repo/libraryRepository';
import type { Services } from '../services';
import { updateSettings, useSettings, type Settings } from '../settings/settings';
import type { FileRef, FolderStyle, PendingSave, RootFolder, ViewState } from '../storage/localStore';
import { Icon } from '../ui/Icon';
import { anchorOf, Menu, Popover, type Anchor, type MenuItem } from '../ui/Popover';
import { COVER_COLORS, coverFor, coverStyle, patternFor } from './covers';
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
  onNeedLogin: () => void;
  onSettings: () => void;
  /** Muda quando algo foi enviado, para atualizar a tela. */
  refreshKey: number;
  notice: string | null;
  onDismissNotice: () => void;
};

const shortDate = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' });

function when(ms: number | string | undefined) {
  if (!ms) return '';
  const d = new Date(ms);
  const today = new Date();
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000);
  if (days <= 0) return 'hoje';
  if (days === 1) return 'ontem';
  return shortDate.format(d).replace('.', '');
}

const bare = (name: string) => name.replace(/\.pdf$/i, '');

function progressText(v: ViewState | undefined) {
  if (!v?.pageCount) return null;
  return `Página ${v.page + 1} de ${v.pageCount}`;
}

const toRef = (e: PdfEntry, ctx: OpenContext): FileRef => ({
  id: e.id,
  name: e.name,
  parentId: e.parentId,
  modifiedTime: e.modifiedTime,
  thumbnailLink: e.thumbnailLink,
  size: e.size,
  rootId: ctx.rootId,
  path: ctx.path,
});

const toEntry = (f: FileRef): PdfEntry => ({
  kind: 'pdf',
  id: f.id,
  name: f.name,
  parentId: f.parentId,
  modifiedTime: f.modifiedTime,
  size: f.size,
  thumbnailLink: f.thumbnailLink,
});

export function LibraryScreen(props: Props) {
  const { services, place, onPlace, onOpen, onNeedLogin, onSettings, refreshKey, notice, onDismissNotice } = props;
  const { repo, store, saver } = services;
  const settings = useSettings();
  const [roots, setRoots] = useState<RootFolder[]>([]);
  const [styles, setStyles] = useState<Record<string, FolderStyle>>({});
  const [recents, setRecents] = useState<FileRef[]>([]);
  const [favorites, setFavorites] = useState<FileRef[]>([]);
  const [views, setViews] = useState<Record<string, ViewState>>({});
  const [pending, setPending] = useState<PendingSave[]>([]);
  const [picking, setPicking] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [sending, setSending] = useState(false);
  const [tick, setTick] = useState(0);

  const reloadLocal = useCallback(async () => {
    const [r, s, rec, fav, v, p] = await Promise.all([
      repo.roots(),
      store.getFolderStyles(),
      store.getRecents(),
      store.getFavorites(),
      store.getAllViews(),
      store.listPending(),
    ]);
    setRoots(r);
    setStyles(s);
    setRecents(rec);
    setFavorites(fav);
    setViews(v);
    setPending(p);
  }, [repo, store]);

  useEffect(() => {
    void reloadLocal();
  }, [reloadLocal, refreshKey, tick]);

  const go = (p: Place) => {
    setDrawer(false);
    onPlace(p);
  };

  const sendPending = async () => {
    setSending(true);
    const results = await saver.flushAll();
    setSending(false);
    if (results.some((r) => r.kind === 'error' && r.error instanceof AuthError)) onNeedLogin();
    setTick((n) => n + 1);
  };

  const addRoot = async (f: RootFolder) => {
    await repo.addRoot(f);
    setPicking(false);
    await reloadLocal();
    go({ view: 'folder', trail: [f] });
  };

  const toggleFavorite = async (ref: FileRef) => {
    await store.toggleFavorite(ref);
    setFavorites(await store.getFavorites());
  };

  const setColor = async (folderId: string, color: string) => {
    await store.setFolderStyle(folderId, { color, icon: 'folder' });
    setStyles(await store.getFolderStyles());
  };

  const removeRoot = async (id: string) => {
    await repo.removeRoot(id);
    await reloadLocal();
    go({ view: 'home' });
  };

  const favoriteIds = useMemo(() => new Set(favorites.map((f) => f.id)), [favorites]);
  const pendingIds = useMemo(() => new Set(pending.map((p) => p.fileId)), [pending]);
  const openedAt = useMemo(() => new Map(recents.map((r) => [r.id, r.openedAt ?? 0])), [recents]);

  const shared: Shared = {
    roots,
    styles,
    views,
    favoriteIds,
    pendingIds,
    openedAt,
    settings,
    onOpen,
    toggleFavorite,
    setColor,
  };

  const current = place.view === 'folder' ? place.trail[0]?.id : place.view;

  return (
    <div className={drawer ? 'library drawer-open' : 'library'}>
      <aside className="sidebar" aria-label="Navegação">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="book" size={20} />
          </span>
          <span className="brand-name">Margem.</span>
        </div>

        <nav className="side-group">
          <p className="side-label">Biblioteca</p>
          <SideItem icon="home" label="Início" active={current === 'home'} onClick={() => go({ view: 'home' })} />
          <SideItem icon="clock" label="Recentes" active={current === 'recent'} onClick={() => go({ view: 'recent' })} />
          <SideItem icon="star" label="Favoritos" active={current === 'favorites'} onClick={() => go({ view: 'favorites' })} />
        </nav>

        <nav className="side-group">
          <div className="side-label-row">
            <p className="side-label">Pastas do Drive</p>
            <button className="side-add" onClick={() => setPicking(true)} aria-label="Adicionar pasta do Drive">
              <Icon name="plus" size={16} />
            </button>
          </div>
          {roots.map((r) => (
            <SideItem
              key={r.id}
              dot={coverFor(r.id, styles[r.id]?.color).line}
              label={r.name}
              active={current === r.id}
              onClick={() => go({ view: 'folder', trail: [r] })}
            />
          ))}
          {roots.length === 0 && <p className="side-empty">Nenhuma pasta ainda.</p>}
        </nav>

        <div className="side-bottom">
          <SideItem icon="settings" label="Ajustes" onClick={onSettings} />
        </div>
      </aside>
      <div className="drawer-scrim" onClick={() => setDrawer(false)} />

      <main className="library-main">
        <button className="menu-button icon-button" onClick={() => setDrawer(true)} aria-label="Abrir menu">
          <Icon name="menu" />
        </button>

        {notice && (
          <div className="banner warn" role="status">
            <Icon name="alert" size={18} />
            <span>{notice}</span>
            <button className="text-button" onClick={onDismissNotice}>
              Entendi
            </button>
          </div>
        )}

        {place.view === 'home' && (
          <Home
            {...shared}
            recents={recents}
            pending={pending}
            sending={sending}
            onSend={() => void sendPending()}
            onAddFolder={() => setPicking(true)}
            onFolder={(r) => go({ view: 'folder', trail: [r] })}
          />
        )}
        {place.view === 'recent' && (
          <FileCollection
            {...shared}
            title="Recentes"
            subtitle="Os últimos PDFs que você abriu, do mais novo ao mais antigo."
            files={recents}
            empty="Os PDFs que você abrir aparecem aqui."
          />
        )}
        {place.view === 'favorites' && (
          <FileCollection
            {...shared}
            title="Favoritos"
            subtitle="Para marcar um PDF, toque em ⋯ embaixo da capa."
            files={favorites}
            empty="Nenhum favorito ainda. Toque em ⋯ embaixo da capa de um PDF e escolha “Favoritar”."
          />
        )}
        {place.view === 'folder' && (
          <FolderView
            {...shared}
            key={place.trail.map((c) => c.id).join('/')}
            repo={repo}
            trail={place.trail}
            onTrail={(trail) => onPlace({ view: 'folder', trail })}
            onNeedLogin={onNeedLogin}
            onRemoveRoot={(id) => void removeRoot(id)}
            refreshKey={refreshKey + tick}
          />
        )}
      </main>

      {picking && <FolderPicker repo={repo} onPick={(f) => void addRoot(f)} onClose={() => setPicking(false)} />}
    </div>
  );
}

type Shared = {
  roots: RootFolder[];
  styles: Record<string, FolderStyle>;
  views: Record<string, ViewState>;
  favoriteIds: Set<string>;
  pendingIds: Set<string>;
  openedAt: Map<string, number>;
  settings: Settings;
  onOpen: (entry: PdfEntry, ctx: OpenContext) => void;
  toggleFavorite: (ref: FileRef) => Promise<void>;
  setColor: (folderId: string, color: string) => Promise<void>;
};

function SideItem({ icon, dot, label, active, onClick }: { icon?: string; dot?: string; label: string; active?: boolean; onClick: () => void }) {
  return (
    <button className={active ? 'side-item active' : 'side-item'} onClick={onClick} aria-current={active ? 'page' : undefined}>
      {icon && <Icon name={icon} size={18} />}
      {dot && <span className="side-dot" style={{ background: dot }} />}
      <span className="side-text">{label}</span>
    </button>
  );
}

// ---------------------------------------------------------------- Início

function Home(
  props: Shared & {
    recents: FileRef[];
    pending: PendingSave[];
    sending: boolean;
    onSend: () => void;
    onAddFolder: () => void;
    onFolder: (r: RootFolder) => void;
  },
) {
  const { roots, styles, recents, views, pending, sending, onSend, onAddFolder, onFolder, onOpen } = props;
  const last = recents[0];
  const lastView = last ? views[last.id] : undefined;
  const failed = pending.filter((p) => p.status === 'error');

  return (
    <>
      <header className="lib-header">
        <div>
          <h1 className="display">Minhas apostilas</h1>
          <p className="lead">As pastas do Drive que você escolheu e o ponto onde parou em cada PDF.</p>
        </div>
        <div className="lib-actions">
          <button className="primary-button" onClick={onAddFolder}>
            <Icon name="plus" size={18} />
            Adicionar pasta
          </button>
        </div>
      </header>

      {last && (
        <section className="resume" aria-label="Continue de onde parou">
          <div className="resume-text">
            <p className="resume-label">Continue de onde parou</p>
            <h2 className="resume-title">{bare(last.name)}</h2>
            <p className="resume-meta">
              {[progressText(lastView), last.openedAt ? `aberto ${when(last.openedAt)}` : null].filter(Boolean).join(', ')}
            </p>
            <button className="resume-button" onClick={() => onOpen(toEntry(last), { rootId: last.rootId, path: last.path ?? [] })}>
              Continuar leitura
            </button>
          </div>
          <div className="resume-art" aria-hidden="true">
            <div className="resume-sheet back" />
            <div className="resume-sheet">
              <Thumb link={last.thumbnailLink} />
            </div>
          </div>
        </section>
      )}

      {pending.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2 className="section-title">Envios pendentes</h2>
            <span className="count">{pending.length}</span>
            <button className="secondary-button push" onClick={onSend} disabled={sending}>
              <Icon name="cloud-up" size={18} />
              {sending ? 'Enviando…' : 'Enviar agora'}
            </button>
          </div>
          <ul className="pending-list">
            {pending.map((p) => (
              <li key={p.fileId} className={p.status === 'error' ? 'pending-row error' : 'pending-row'}>
                <span className="pending-icon">
                  <Icon name={p.status === 'error' ? 'alert' : 'cloud-up'} size={18} />
                </span>
                <span className="pending-text">
                  <span className="pending-name">{bare(p.name)}</span>
                  <span className="pending-meta">
                    {p.status === 'error'
                      ? (p.lastError ?? 'O envio falhou. As anotações estão guardadas no iPad.')
                      : 'Anotações guardadas no iPad, esperando para ir ao Drive.'}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          {failed.length > 0 && <p className="hint">Nada se perde: o app tenta de novo sempre que você abre ou fecha um PDF.</p>}
        </section>
      )}

      <section className="section">
        <div className="section-head">
          <h2 className="section-title">Suas pastas</h2>
          {roots.length > 0 && <span className="count">{roots.length}</span>}
        </div>
        {roots.length === 0 ? (
          <div className="empty">
            <p className="empty-title">Escolha a primeira pasta</p>
            <p className="muted">O app só mostra as pastas do Google Drive que você adicionar, e nunca apaga nada nelas.</p>
            <button className="primary-button" onClick={onAddFolder}>
              <Icon name="plus" size={18} />
              Adicionar pasta do Drive
            </button>
          </div>
        ) : (
          <div className="shelf">
            {roots.map((r) => (
              <FolderCard key={r.id} id={r.id} name={r.name} color={styles[r.id]?.color} onClick={() => onFolder(r)} />
            ))}
          </div>
        )}
      </section>
    </>
  );
}

// ---------------------------------------------------------------- Recentes e Favoritos

function FileCollection(props: Shared & { title: string; subtitle: string; files: FileRef[]; empty: string }) {
  const { title, subtitle, files, empty } = props;
  return (
    <>
      <header className="lib-header">
        <div>
          <h1 className="display">{title}</h1>
          <p className="lead">{subtitle}</p>
        </div>
      </header>
      {files.length === 0 ? (
        <p className="muted empty-line">{empty}</p>
      ) : (
        <div className={props.settings.libraryView === 'list' ? 'rows' : 'shelf'}>
          {files.map((f) => (
            <PdfItem key={f.id} {...props} entry={toEntry(f)} ctx={{ rootId: f.rootId, path: f.path ?? [] }} />
          ))}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Pasta

const SORT_NAMES: Record<Settings['librarySort'], string> = {
  opened: 'Último aberto',
  modified: 'Última alteração',
  name: 'Nome',
};

function FolderView(
  props: Shared & {
    repo: Services['repo'];
    trail: Crumb[];
    onTrail: (t: Crumb[]) => void;
    onNeedLogin: () => void;
    onRemoveRoot: (id: string) => void;
    refreshKey: number;
  },
) {
  const { repo, trail, onTrail, onNeedLogin, onRemoveRoot, refreshKey, styles, settings, openedAt, setColor } = props;
  const here = trail[trail.length - 1];
  const root = trail[0];
  const [entries, setEntries] = useState<LibraryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [reload, setReload] = useState(0);
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [sortMenu, setSortMenu] = useState<Anchor | null>(null);
  const [colorMenu, setColorMenu] = useState<Anchor | null>(null);

  useEffect(() => {
    let alive = true;
    setError(null);
    repo
      .list(here.id)
      .then((e) => alive && setEntries(e))
      .catch((e: Error) => {
        if (!alive) return;
        if (e instanceof AuthError) onNeedLogin();
        else setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [repo, here.id, refreshKey, reload, onNeedLogin]);

  const shown = useMemo(() => {
    if (!entries) return null;
    const q = query.trim().toLocaleLowerCase('pt-BR');
    const list = q ? entries.filter((e) => e.name.toLocaleLowerCase('pt-BR').includes(q)) : [...entries];
    const folders = list.filter((e) => e.kind === 'folder');
    const pdfs = list.filter((e): e is PdfEntry => e.kind === 'pdf');
    const byName = (a: LibraryEntry, b: LibraryEntry) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true });
    folders.sort(byName);
    if (settings.librarySort === 'name') pdfs.sort(byName);
    else if (settings.librarySort === 'modified') pdfs.sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
    else pdfs.sort((a, b) => (openedAt.get(b.id) ?? 0) - (openedAt.get(a.id) ?? 0) || byName(a, b));
    return { folders, pdfs };
  }, [entries, query, settings.librarySort, openedAt]);

  const cover = coverFor(root.id, styles[root.id]?.color);
  const isRoot = trail.length === 1;
  const list = settings.libraryView === 'list';
  const path = trail.map((c) => c.name);

  return (
    <>
      <header className="lib-header">
        <div className="lib-title-block">
          {trail.length > 1 && (
            <nav className="crumbs" aria-label="Caminho">
              {trail.slice(0, -1).map((c, i) => (
                <button key={c.id} className="crumb" onClick={() => onTrail(trail.slice(0, i + 1))}>
                  {c.name}
                </button>
              ))}
            </nav>
          )}
          <h1 className="display with-dot">
            <span className="title-dot" style={{ background: cover.line }} />
            {here.name}
          </h1>
        </div>
        <div className="lib-actions">
          <label className="search">
            <Icon name="search" size={17} />
            <input
              type="search"
              placeholder="Buscar nesta pasta"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              enterKeyHint="search"
            />
          </label>
          <button className="icon-button framed" onClick={(e) => setMenu(anchorOf(e.currentTarget))} aria-label="Mais opções da pasta">
            <Icon name="dots" />
          </button>
        </div>
      </header>

      <div className="section-head tools-row">
        <h2 className="section-title">Nesta pasta</h2>
        {shown && <span className="count">{shown.folders.length + shown.pdfs.length}</span>}
        <div className="push view-tools">
          <button className="chip-button" onClick={(e) => setSortMenu(anchorOf(e.currentTarget))}>
            <Icon name="sort" size={16} />
            {SORT_NAMES[settings.librarySort]}
          </button>
          <div className="segmented" role="group" aria-label="Modo de exibição">
            <button aria-pressed={!list} onClick={() => updateSettings({ libraryView: 'grid' })} aria-label="Ver em grade">
              <Icon name="grid" size={16} />
            </button>
            <button aria-pressed={list} onClick={() => updateSettings({ libraryView: 'list' })} aria-label="Ver em lista">
              <Icon name="list" size={16} />
            </button>
          </div>
        </div>
      </div>

      {error && <p className="error-text">{error}</p>}
      {!shown && !error && (
        <div className="center-message small">
          <div className="spinner" />
        </div>
      )}
      {shown && shown.folders.length + shown.pdfs.length === 0 && (
        <p className="muted empty-line">{query ? 'Nada com esse nome nesta pasta.' : 'Esta pasta não tem PDFs nem subpastas.'}</p>
      )}
      {shown && shown.folders.length + shown.pdfs.length > 0 && (
        <div className={list ? 'rows' : 'shelf'}>
          {shown.folders.map((f) =>
            list ? (
              <button key={f.id} className="row-item" onClick={() => onTrail([...trail, { id: f.id, name: f.name }])}>
                <span className="row-folder" style={coverStyle(cover)}>
                  <Icon name="folder" size={20} />
                </span>
                <span className="row-main">
                  <span className="row-name">{f.name}</span>
                  <span className="row-meta">Pasta</span>
                </span>
                <Icon name="chevron-right" size={16} />
              </button>
            ) : (
              <FolderCard key={f.id} id={f.id} name={f.name} color={styles[root.id]?.color ?? cover.id} onClick={() => onTrail([...trail, { id: f.id, name: f.name }])} />
            ),
          )}
          {shown.pdfs.map((e) => (
            <PdfItem key={e.id} {...props} entry={e} ctx={{ rootId: root.id, path }} />
          ))}
        </div>
      )}

      {menu && (
        <Menu
          anchor={menu}
          onClose={() => setMenu(null)}
          items={[
            { label: 'Atualizar', icon: 'refresh', onSelect: () => setReload((n) => n + 1) },
            ...(isRoot
              ? ([
                  { label: 'Cor da pasta', icon: 'folder', onSelect: () => setColorMenu(menu) },
                  'divider',
                  { label: 'Tirar do app', icon: 'minus', danger: true, onSelect: () => onRemoveRoot(root.id) },
                ] as (MenuItem | 'divider')[])
              : []),
          ]}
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
      {colorMenu && (
        <Popover anchor={colorMenu} onClose={() => setColorMenu(null)} label="Cor da pasta">
          <p className="pop-title">Cor da pasta</p>
          <div className="cover-swatches">
            {COVER_COLORS.map((c) => (
              <button
                key={c.id}
                className={cover.id === c.id ? 'cover-swatch on' : 'cover-swatch'}
                style={{ background: c.bg, borderColor: c.line }}
                onClick={() => {
                  void setColor(root.id, c.id);
                  setColorMenu(null);
                }}
                aria-label={c.name}
              />
            ))}
          </div>
          <p className="pop-note">Só no app. Nada muda no Drive.</p>
        </Popover>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Peças

function FolderCard({ id, name, color, onClick }: { id: string; name: string; color?: string; onClick: () => void }) {
  const c = coverFor(id, color);
  return (
    <button className="folder-card" onClick={onClick} style={coverStyle(c)}>
      <span className={`folder-cover pattern-${patternFor(id)}`}>
        <span className="spine" />
        <span className="folder-name">{name}</span>
      </span>
      <span className="card-caption">
        <span className="card-name">{name}</span>
        <span className="card-meta">Pasta do Drive</span>
      </span>
    </button>
  );
}

function PdfItem(props: Shared & { entry: PdfEntry; ctx: OpenContext }) {
  const { entry, ctx, styles, views, favoriteIds, pendingIds, settings, onOpen, toggleFavorite } = props;
  const [menu, setMenu] = useState<Anchor | null>(null);
  const c = coverFor(ctx.rootId, ctx.rootId ? styles[ctx.rootId]?.color : undefined);
  const view = views[entry.id];
  const fav = favoriteIds.has(entry.id);
  const meta = [progressText(view), pendingIds.has(entry.id) ? 'envio pendente' : `alterado ${when(entry.modifiedTime)}`]
    .filter(Boolean)
    .join(', ');
  const open = () => onOpen(entry, ctx);
  const more = (
    <button className="more-button" onClick={(e) => setMenu(anchorOf(e.currentTarget))} aria-label={`Opções de ${bare(entry.name)}`}>
      <Icon name="dots" size={18} />
    </button>
  );
  const progress = view?.pageCount ? Math.min(1, ((view.furthestPage ?? view.page) + 1) / view.pageCount) : 0;

  return (
    <div className={settings.libraryView === 'list' ? 'pdf-row' : 'pdf-card'} style={coverStyle(c)}>
      {settings.libraryView === 'list' ? (
        <>
          <button className="row-item" onClick={open}>
            <span className="row-thumb">
              <Thumb link={entry.thumbnailLink} />
            </span>
            <span className="row-main">
              <span className="row-name">
                {bare(entry.name)}
                {fav && <Icon name="star" size={14} fill />}
              </span>
              <span className="row-meta">{meta}</span>
            </span>
          </button>
          {more}
        </>
      ) : (
        <>
          <button className="pdf-cover" onClick={open} aria-label={`Abrir ${bare(entry.name)}`}>
            <span className="spine" />
            <Thumb link={entry.thumbnailLink} />
            {fav && (
              <span className="fav-badge">
                <Icon name="star" size={13} fill />
              </span>
            )}
            {progress > 0 && <span className="progress" style={{ width: `${progress * 100}%` }} />}
          </button>
          <div className="card-caption with-more">
            <button className="caption-text" onClick={open}>
              <span className="card-name">{bare(entry.name)}</span>
              <span className="card-meta">{meta}</span>
            </button>
            {more}
          </div>
        </>
      )}
      {menu && (
        <Menu
          anchor={menu}
          onClose={() => setMenu(null)}
          items={[
            { label: 'Abrir', icon: 'doc', onSelect: open },
            { label: fav ? 'Tirar dos favoritos' : 'Favoritar', icon: 'star', onSelect: () => void toggleFavorite(toRef(entry, ctx)) },
          ]}
        />
      )}
    </div>
  );
}

function Thumb({ link }: { link?: string }) {
  const [failed, setFailed] = useState(false);
  if (!link || failed) {
    return (
      <span className="thumb placeholder">
        <Icon name="doc" size={26} />
      </span>
    );
  }
  return <img className="thumb" src={link} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}
