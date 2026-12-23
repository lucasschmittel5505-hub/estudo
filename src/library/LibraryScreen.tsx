/**
 * Biblioteca: a barra lateral e o lugar aberto. Entrar numa pasta troca o conteúdo, não a
 * tela. Tudo aparece na hora com o que está guardado no aparelho e se atualiza por trás.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { titleImage } from '../notebook/coverTitle';
import type { Paper } from '../notebook/paper';
import type { Services } from '../services';
import { updateSettings, useSettings } from '../settings/settings';
import type { FileRef, PendingSave, RootFolder, ViewState } from '../storage/localStore';
import { addFolderBack, removeFolder } from '../sync/folders';
import { Icon } from '../ui/Icon';
import { SyncButton } from '../ui/SyncButton';
import { canOpen, DEVICE, useOffline, useSyncState } from '../ui/useSync';
import { NameSheet, StyleSheet } from './Dialogs';
import { FolderPicker } from './FolderPicker';
import { NotebookSheet } from './NotebookSheet';
import { loadCached, refreshList } from './lists';
import { last, toRef, type Crumb, type OpenContext, type PdfEntry, type Place } from './model';
import { Collection, FolderView, Home } from './Places';
import type { Dialog, ShelfContext } from './shelf';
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

export function LibraryScreen(props: Props) {
  const { services, place, onPlace, onOpen, onRenamed, onSettings, refreshKey, notice, onDismissNotice } = props;
  const { repo, store, sync, offline } = services;
  const settings = useSettings();
  const state = useSyncState(sync);
  const kept = useOffline(services);
  const sidebar = useSidebar();
  const [roots, setRoots] = useState<RootFolder[] | null>(null);
  const [recents, setRecents] = useState<FileRef[]>([]);
  const [favorites, setFavorites] = useState<FileRef[]>([]);
  const [views, setViews] = useState<Record<string, ViewState>>({});
  const [pending, setPending] = useState<PendingSave[]>([]);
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
    const [{ notebookInWorker }, title] = await Promise.all([import('../workers/pdfWorkerClient'), titleImage(name)]);
    const entry = await repo.createPdf(name, last(parent).id, await notebookInWorker(color, paper, title), color);
    // Abre já na primeira folha, e não na capa.
    await store.setView(entry.id, { page: 1, zoom: 1, offsetInPage: -0.01, updatedAt: Date.now(), pageCount: 2 }).catch(() => undefined);
    await loadCached(repo, last(parent).id);
    onOpen(entry, { rootId: parent[0].id, path: parent.map((c) => c.name) });
  };

  const rename = async ({ target, parentId }: Extract<Dialog, { kind: 'rename' }>, wanted: string) => {
    const name = await repo.rename(target, wanted);
    onRenamed(target.id, name);
    if (parentId) await refreshList(repo, parentId).catch(() => loadCached(repo, parentId));
    await reload();
    setDialog(null);
  };

  const paint = (id: string, color: string) =>
    void repo.paintFolder(id, color).catch(() => setToast('A cor mudou aqui, mas não no Google Drive. Para mudar lá também, escolha a cor de novo com internet.'));

  const favoriteIds = useMemo(() => new Set(favorites.map((f) => f.id)), [favorites]);
  const pendingIds = useMemo(() => new Set(pending.map((p) => p.fileId)), [pending]);

  const live = state.online && state.connected;
  const shelf: ShelfContext = {
    repo,
    live,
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
    syncNow: () => withDrive('Para sincronizar', () => void sync.syncNow()),
    openSidebar: sidebar.open ? undefined : () => sidebar.set(true),
    addFromDrive: () => withDrive('Para adicionar uma pasta do Drive', () => setPicking(true)),
    ask: (d) => {
      if (d.kind === 'style') setDialog(d);
      else withDrive(d.kind === 'new' ? 'Para criar uma pasta' : d.kind === 'notebook' ? 'Para criar um caderno' : 'Para mudar o nome', () => setDialog(d));
    },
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
