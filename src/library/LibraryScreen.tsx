/**
 * Biblioteca: a barra lateral e o lugar aberto. Entrar numa pasta troca o conteúdo, não a
 * tela. Tudo aparece na hora com o que está guardado no aparelho e se atualiza por trás.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import type { Paper } from '../notebook/paper';
import type { Services } from '../services';
import { updateSettings, useSettings } from '../settings/settings';
import type { FileRef, PendingSave, RootFolder, ViewState } from '../storage/localStore';
import { addFolderBack, removeFolder } from '../sync/folders';
import { Icon } from '../ui/Icon';
import { SyncButton } from '../ui/SyncButton';
import { canOpen, DEVICE, useOffline, useSyncState } from '../ui/useSync';
import { manageMessage, NameSheet, StyleSheet } from './Dialogs';
import { FolderPicker } from './FolderPicker';
import { NotebookSheet } from './NotebookSheet';
import { draftNotebook } from './draftNotebook';
import { loadCached, refreshList } from './lists';
import { last, toRef, type Crumb, type OpenContext, type PdfEntry, type Place } from './model';
import { Collection, FolderView, Home } from './Places';
import type { Dialog, ShelfActions, ShelfContext } from './shelf';
import { Sidebar } from './Sidebar';
import { useScrollMemory } from './useScrollMemory';

type Props = {
  services: Services;
  place: Place;
  onPlace: (p: Place) => void;
  onOpen: (entry: PdfEntry, ctx: OpenContext) => void;
  /** Uma pasta ou PDF mudou de nome no Drive. */
  onRenamed: (id: string, name: string) => void;
  onSettings: () => void;
  /** Muda quando algo foi enviado, para atualizar a tela. */
  refreshKey: number;
  notice: string | null;
  onDismissNotice: () => void;
};

const NO_FAVORITES = 'Para guardar um PDF aqui, toque nos três pontos ao lado do nome dele e escolha “Favoritar”.';

function useMedia(query: string) {
  const media = useMemo(() => window.matchMedia(query), [query]);
  return useSyncExternalStore(
    (fn) => {
      media.addEventListener('change', fn);
      return () => media.removeEventListener('change', fn);
    },
    () => media.matches,
  );
}

/** Aberta com o iPad deitado, fechada em pé; cada posição lembra a escolha. No iPhone, abre por cima. */
function useSidebar() {
  const { sidebar } = useSettings();
  const phone = useMedia('(max-width: 700px)');
  const side = useMedia('(orientation: landscape)') ? 'wide' : 'tall';
  const [over, setOver] = useState(false);
  return {
    phone,
    open: phone ? over : sidebar[side],
    set: (open: boolean) => (phone ? setOver(open) : updateSettings({ sidebar: { ...sidebar, [side]: open } })),
  };
}

/** O que a biblioteca mostrava: ao voltar de um PDF ela nasce pronta, sem piscar. */
const shown: { roots: RootFolder[] | null; recents: FileRef[]; favorites: FileRef[]; views: Record<string, ViewState>; pending: PendingSave[] } = {
  roots: null,
  recents: [],
  favorites: [],
  views: {},
  pending: [],
};

/** Estado que sobrevive à saída da tela e só muda (e redesenha) se o conteúdo mudou mesmo. */
function useShown<K extends keyof typeof shown>(key: K) {
  const [value, setValue] = useState(shown[key]);
  const put = useCallback(
    (next: (typeof shown)[K]) => {
      if (JSON.stringify(next) === JSON.stringify(shown[key])) return setValue(shown[key]);
      shown[key] = next;
      setValue(next);
    },
    [key],
  );
  return [value, put] as const;
}

export function LibraryScreen(props: Props) {
  const { services, place, onPlace, onOpen, onRenamed, onSettings, refreshKey, notice, onDismissNotice } = props;
  const { repo, store, sync, offline } = services;
  const settings = useSettings();
  const state = useSyncState(sync);
  const kept = useOffline(services);
  const sidebar = useSidebar();
  const [roots, setRoots] = useShown('roots');
  const [recents, setRecents] = useShown('recents');
  const [favorites, setFavorites] = useShown('favorites');
  const [views, setViews] = useShown('views');
  const [pending, setPending] = useShown('pending');
  const [picking, setPicking] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const [r, rec, fav, v, p] = await Promise.all([repo.roots(), store.getRecents(), store.getFavorites(), store.getAllViews(), store.listPending()]);
    setRoots(r);
    setRecents(rec);
    setFavorites(fav);
    setViews(v);
    setPending(p);
  }, [repo, store, setRoots, setRecents, setFavorites, setViews, setPending]);

  // Depois de cada envio ou busca, relê o que está guardado.
  useEffect(() => {
    void reload();
  }, [reload, refreshKey, state.lastSyncAt, state.pendingCount]);
  const wasBusy = useRef(state.busy);
  useEffect(() => {
    // Terminou, mesmo que com erro: o começo não muda nada do que está guardado.
    if (wasBusy.current && !state.busy) void reload();
    wasBusy.current = state.busy;
  }, [reload, state.busy]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const connect = () => void sync.connect();
  /** Mudanças no Drive são feitas na hora: sem internet ou sem a conta, avisa em vez de abrir a janela. */
  const withDrive = (what: string, run: () => void) => {
    if (!state.online) setToast(`${what} é preciso internet.`);
    else if (!state.connected) connect();
    else run();
  };

  const addRoot = async (f: RootFolder) => {
    await repo.addRoot(f);
    setPicking(false);
    await reload();
    onPlace(roots?.length ? { view: 'folder', trail: [f] } : { view: 'home' });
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

  const createFolder = async (parent: string, name: string) => {
    await repo.createFolder(name, parent);
    await loadCached(repo, parent);
    setDialog(null);
  };

  const createNotebook = async (parent: Crumb[], name: string, color: string, paper: Paper) => {
    const entry = await repo.createPdf(name, last(parent).id, await draftNotebook(name, color, paper), color);
    // Abre já na primeira folha, e não na capa.
    void store.setView(entry.id, { page: 1, zoom: 1, offsetInPage: -0.01, updatedAt: Date.now(), pageCount: 2 }).catch(() => undefined);
    void loadCached(repo, last(parent).id);
    onOpen(entry, { rootId: parent[0].id, path: parent.map((c) => c.name) });
  };

  /** O nome novo aparece na hora; se o Drive recusar, volta o antigo com um aviso. */
  const rename = (dialog: Extract<Dialog, { kind: 'rename' }>, wanted: string) => {
    const { target, parentId } = dialog;
    const show = async (name: string) => {
      onRenamed(target.id, name);
      if (parentId) await loadCached(repo, parentId);
      await reload();
    };
    return new Promise<void>((done, refuse) => {
      let closed = false;
      const early = (name: string) => {
        closed = true;
        setDialog(null);
        void show(name);
        done();
      };
      repo.rename(target, wanted, early).then(
        async (name) => {
          await show(name);
          if (parentId) void refreshList(repo, parentId).catch(() => undefined);
          setDialog((now) => (now === dialog ? null : now));
          done();
        },
        async (err: unknown) => {
          if (!closed) return refuse(err);
          await show(target.kind === 'pdf' ? `${target.name}.pdf` : target.name);
          setToast(`O nome não mudou. ${manageMessage(err)}`);
        },
      );
    });
  };

  const paint = (id: string, color: string) =>
    void repo.paintFolder(id, color).catch(() => setToast('A cor mudou aqui, mas não no Google Drive. Para mudar lá também, escolha a cor de novo com internet.'));

  const favoriteIds = useMemo(() => new Set(favorites.map((f) => f.id)), [favorites]);
  const pendingIds = useMemo(() => new Set(pending.map((p) => p.fileId)), [pending]);

  const live = state.online && state.connected;
  useEffect(() => {
    if (live) void repo.reserve().catch(() => undefined);
  }, [repo, live]);
  // As ações são sempre as mesmas funções: uma capa só se redesenha se algo dela mudou.
  const actions: ShelfActions = {
    open: ({ entry, ctx }) => {
      if (canOpen(entry.id, state, kept)) onOpen(entry, ctx);
      else setToast(`Este PDF não está guardado no ${DEVICE}. Conecte à internet para abrir.`);
    },
    toggleFavorite: (item) => {
      const { id } = item.entry;
      setFavorites(favoriteIds.has(id) ? favorites.filter((f) => f.id !== id) : [toRef(item), ...favorites]);
      void store.toggleFavorite(toRef(item)).then(reload, reload);
    },
    removeRoot: (id) => void removeRoot(id),
    syncNow: () => withDrive('Para sincronizar', () => void sync.syncNow()),
    addFromDrive: () => withDrive('Para adicionar uma pasta do Drive', () => setPicking(true)),
    ask: (d) => {
      if (d.kind === 'style') setDialog(d);
      // O caderno nasce no aparelho: com ids na reserva, nem precisa de internet.
      else if (d.kind === 'notebook' && !live) repo.reserve(1).then(() => setDialog(d), () => withDrive('Para criar um caderno', () => setDialog(d)));
      else withDrive(d.kind === 'new' ? 'Para criar uma pasta' : 'Para mudar o nome', () => setDialog(d));
    },
  };
  const latest = useRef(actions);
  useLayoutEffect(() => {
    latest.current = actions;
  });
  const steady = useMemo<ShelfActions>(
    () => ({
      open: (item) => latest.current.open(item),
      toggleFavorite: (item) => latest.current.toggleFavorite(item),
      removeRoot: (id) => latest.current.removeRoot(id),
      syncNow: () => latest.current.syncNow(),
      addFromDrive: () => latest.current.addFromDrive(),
      ask: (d) => latest.current.ask(d),
    }),
    [],
  );
  const shelf: ShelfContext = {
    ...steady,
    repo,
    live,
    views,
    favoriteIds,
    pendingIds,
    settings,
    kept,
    offline,
    canOpen: (id) => canOpen(id, state, kept),
    openSidebar: sidebar.open ? undefined : () => sidebar.set(true),
  };

  const home = () => onPlace({ view: 'home' });
  const { ref: scroller, turn, key } = useScrollMemory(place);
  const single = roots?.length === 1;

  return (
    <div className="library">
      {sidebar.open && roots && (
        <Sidebar shelf={shelf} roots={roots} place={place} over={sidebar.phone} onPlace={onPlace} onSettings={onSettings} onClose={() => sidebar.set(false)} />
      )}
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
              roots={roots}
              recents={recents}
              favorites={favorites}
              live={live}
              lastSyncAt={state.lastSyncAt}
              onFolder={(trail) => onPlace({ view: 'folder', trail, fromHome: true })}
              onSettings={onSettings}
            />
          )}
          {place.view === 'recent' && <Collection shelf={shelf} title="Recentes" files={recents} empty="Os PDFs que você abrir aparecem aqui." onBack={home} />}
          {place.view === 'favorites' && <Collection shelf={shelf} title="Favoritos" files={favorites} empty={NO_FAVORITES} onBack={home} />}
          {place.view === 'folder' && (
            <FolderView
              key={last(place.trail).id}
              shelf={shelf}
              online={state.online}
              connected={state.connected}
              single={single}
              trail={place.trail}
              openedAt={recents}
              fromHome={!!place.fromHome}
              onTrail={(trail) => (trail.length ? onPlace({ view: 'folder', trail, fromHome: place.fromHome && place.trail.length > 1 && trail.length > 1 }) : home())}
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
      {dialog?.kind === 'new' && (
        <NameSheet
          title="Nova pasta"
          action="Criar"
          working="Criando…"
          note={`Ela é criada no Google Drive, dentro de “${last(dialog.parent).name}”.`}
          onSave={(name) => createFolder(last(dialog.parent).id, name)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'notebook' && (
        <NotebookSheet
          folder={last(dialog.parent).name}
          onCreate={(name, color, paper) => createNotebook(dialog.parent, name, color, paper)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'rename' && (
        <NameSheet
          title={dialog.target.kind === 'pdf' ? 'Renomear PDF' : 'Renomear pasta'}
          action="Salvar"
          working="Salvando…"
          start={dialog.target.name}
          note="O nome muda também no Google Drive."
          onSave={(name) => rename(dialog, name)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'style' && <StyleSheet folder={dialog.folder} onPaint={(color) => paint(dialog.folder.id, color)} onClose={() => setDialog(null)} />}
    </div>
  );
}
