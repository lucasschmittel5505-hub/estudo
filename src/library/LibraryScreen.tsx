/** Biblioteca: as pastas escolhidas do Drive e, dentro delas, subpastas e PDFs. */
import { useCallback, useEffect, useState } from 'react';

import { AuthError } from '../auth/googleAuth';
import type { LibraryEntry } from '../repo/libraryRepository';
import type { Services } from '../services';
import type { PendingSave, RootFolder } from '../storage/localStore';
import { Icon } from '../ui/Icon';
import { FolderPicker } from './FolderPicker';

export type Crumb = { id: string; name: string };
type PdfEntry = Extract<LibraryEntry, { kind: 'pdf' }>;
type ViewMode = 'list' | 'grid';

type Props = {
  services: Services;
  trail: Crumb[];
  onTrail: (trail: Crumb[]) => void;
  onOpen: (entry: PdfEntry) => void;
  onNeedLogin: () => void;
  /** Muda quando algo foi enviado, para atualizar a lista. */
  refreshKey: number;
  notice: string | null;
  onDismissNotice: () => void;
};

const dateFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });

function formatSize(bytes?: number) {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

export function LibraryScreen({ services, trail, onTrail, onOpen, onNeedLogin, refreshKey, notice, onDismissNotice }: Props) {
  const { repo, store, saver } = services;
  const [roots, setRoots] = useState<RootFolder[] | null>(null);
  const [entries, setEntries] = useState<LibraryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<ViewMode>('list');
  const [pending, setPending] = useState<PendingSave[]>([]);
  const [sending, setSending] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const folder = trail[trail.length - 1] as Crumb | undefined;

  useEffect(() => {
    void store.getSetting<ViewMode>('libraryView', 'list').then(setMode);
  }, [store]);

  const loadPending = useCallback(() => store.listPending().then(setPending), [store]);
  useEffect(() => {
    void loadPending();
  }, [loadPending, refreshKey]);

  useEffect(() => {
    let alive = true;
    setError(null);
    if (!folder) {
      void repo.roots().then((r) => alive && setRoots(r));
      return;
    }
    setEntries(null);
    repo
      .list(folder.id)
      .then((e) => alive && setEntries(e))
      .catch((e: Error) => {
        if (!alive) return;
        if (e instanceof AuthError) onNeedLogin();
        else setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [repo, folder, refreshKey, reloadTick, onNeedLogin]);

  const toggleMode = () => {
    const next: ViewMode = mode === 'list' ? 'grid' : 'list';
    setMode(next);
    void store.setSetting('libraryView', next);
  };

  const sendPending = async () => {
    setSending(true);
    const results = await saver.flushAll();
    setSending(false);
    void loadPending();
    if (results.some((r) => r.kind === 'error' && r.error instanceof AuthError)) onNeedLogin();
    setReloadTick((n) => n + 1);
  };

  const addRoot = async (f: RootFolder) => {
    await repo.addRoot(f);
    setPicking(false);
    setRoots(await repo.roots());
  };

  const removeRoot = async (id: string) => {
    await repo.removeRoot(id);
    setRoots(await repo.roots());
  };

  const title = folder ? folder.name : 'Estudo';
  const failed = pending.filter((p) => p.status === 'error');

  return (
    <div className="library">
      <header className="nav-bar">
        {folder ? (
          <button className="bar-button" onClick={() => onTrail(trail.slice(0, -1))}>
            <Icon name="chevron-left" />
            <span className="bar-button-label">{trail.length > 1 ? trail[trail.length - 2].name : 'Estudo'}</span>
          </button>
        ) : (
          <span className="bar-spacer" />
        )}
        <div className="nav-actions">
          {folder && (
            <button className="icon-button" onClick={toggleMode} aria-label={mode === 'list' ? 'Ver em grade' : 'Ver em lista'}>
              <Icon name={mode === 'list' ? 'grid' : 'list'} />
            </button>
          )}
          {folder && (
            <button className="icon-button" onClick={() => setReloadTick((n) => n + 1)} aria-label="Atualizar">
              <Icon name="refresh" />
            </button>
          )}
          {!folder && roots && roots.length > 0 && (
            <button className="text-button" onClick={() => setEditing((v) => !v)}>
              {editing ? 'OK' : 'Editar'}
            </button>
          )}
          {!folder && (
            <button className="icon-button" onClick={() => setPicking(true)} aria-label="Adicionar pasta">
              <Icon name="plus" />
            </button>
          )}
        </div>
      </header>

      <main className="library-body">
        <h1 className="large-title">{title}</h1>

        {notice && (
          <div className="banner warn" role="status">
            <span>{notice}</span>
            <button className="text-button" onClick={onDismissNotice}>
              OK
            </button>
          </div>
        )}

        {pending.length > 0 && (
          <div className={failed.length ? 'banner error' : 'banner'} role="status">
            <span>
              {pending.length === 1
                ? `Anotações de “${pending[0].name}” aguardando envio ao Drive.`
                : `${pending.length} PDFs com anotações aguardando envio ao Drive.`}
              {failed[0]?.lastError ? ` (${failed[0].lastError})` : ''}
            </span>
            <button className="text-button strong" onClick={sendPending} disabled={sending}>
              {sending ? 'Enviando…' : 'Enviar agora'}
            </button>
          </div>
        )}

        {error && <p className="error-text">{error}</p>}

        {!folder && roots && roots.length === 0 && (
          <div className="empty">
            <span className="empty-icon">
              <Icon name="folder" size={40} />
            </span>
            <p className="empty-title">Nenhuma pasta ainda</p>
            <p className="muted">Escolha as pastas do Google Drive com os seus PDFs de estudo.</p>
            <button className="primary-button" onClick={() => setPicking(true)}>
              Adicionar pasta
            </button>
          </div>
        )}

        {!folder && roots && roots.length > 0 && (
          <>
            <p className="section-header">Pastas do Drive</p>
            <ul className="group">
              {roots.map((r) => (
                <li key={r.id} className="row-wrap">
                  {editing && (
                    <button className="remove-button" onClick={() => void removeRoot(r.id)} aria-label={`Tirar ${r.name} do app`}>
                      <Icon name="minus" size={16} />
                    </button>
                  )}
                  <button className="row" onClick={() => !editing && onTrail([{ id: r.id, name: r.name }])}>
                    <span className="row-icon folder">
                      <Icon name="folder" />
                    </span>
                    <span className="row-title">{r.name}</span>
                    {!editing && <Icon name="chevron-right" size={16} />}
                  </button>
                </li>
              ))}
            </ul>
            {editing && <p className="section-footer">Tirar uma pasta do app não apaga nada no Drive.</p>}
          </>
        )}

        {folder && !entries && !error && (
          <div className="center-message small">
            <div className="spinner" />
          </div>
        )}

        {folder && entries && entries.length === 0 && <p className="muted pad">Esta pasta não tem PDFs nem subpastas.</p>}

        {folder && entries && entries.length > 0 && (
          <EntryList
            entries={entries}
            mode={mode}
            pendingIds={new Set(pending.map((p) => p.fileId))}
            onFolder={(e) => onTrail([...trail, { id: e.id, name: e.name }])}
            onPdf={onOpen}
          />
        )}
      </main>

      {picking && <FolderPicker repo={repo} onPick={(f) => void addRoot(f)} onClose={() => setPicking(false)} />}
    </div>
  );
}

function Thumb({ entry }: { entry: PdfEntry }) {
  const [failed, setFailed] = useState(false);
  if (!entry.thumbnailLink || failed) {
    return (
      <span className="thumb placeholder">
        <Icon name="doc" />
      </span>
    );
  }
  return (
    <img
      className="thumb"
      src={entry.thumbnailLink}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

function EntryList({
  entries,
  mode,
  pendingIds,
  onFolder,
  onPdf,
}: {
  entries: LibraryEntry[];
  mode: ViewMode;
  pendingIds: Set<string>;
  onFolder: (e: Extract<LibraryEntry, { kind: 'folder' }>) => void;
  onPdf: (e: PdfEntry) => void;
}) {
  if (mode === 'grid') {
    return (
      <div className="grid">
        {entries.map((e) =>
          e.kind === 'folder' ? (
            <button key={e.id} className="card" onClick={() => onFolder(e)}>
              <span className="card-cover folder">
                <Icon name="folder" size={44} />
              </span>
              <span className="card-title">{e.name}</span>
            </button>
          ) : (
            <button key={e.id} className="card" onClick={() => onPdf(e)}>
              <span className="card-cover">
                <Thumb entry={e} />
              </span>
              <span className="card-title">{e.name.replace(/\.pdf$/i, '')}</span>
              <span className="card-meta">
                {dateFmt.format(new Date(e.modifiedTime))}
                {pendingIds.has(e.id) ? ' · pendente' : ''}
              </span>
            </button>
          ),
        )}
      </div>
    );
  }
  return (
    <ul className="group">
      {entries.map((e) => (
        <li key={e.id}>
          {e.kind === 'folder' ? (
            <button className="row" onClick={() => onFolder(e)}>
              <span className="row-icon folder">
                <Icon name="folder" />
              </span>
              <span className="row-title">{e.name}</span>
              <Icon name="chevron-right" size={16} />
            </button>
          ) : (
            <button className="row tall" onClick={() => onPdf(e)}>
              <Thumb entry={e} />
              <span className="row-text">
                <span className="row-title">{e.name.replace(/\.pdf$/i, '')}</span>
                <span className="row-subtitle">
                  {dateFmt.format(new Date(e.modifiedTime))}
                  {e.size ? ` · ${formatSize(e.size)}` : ''}
                  {pendingIds.has(e.id) ? ' · envio pendente' : ''}
                </span>
              </span>
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
