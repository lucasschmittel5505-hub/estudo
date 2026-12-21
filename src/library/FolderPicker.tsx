/** Folha para escolher uma pasta do Google Drive e adicioná-la ao app. */
import { useEffect, useState } from 'react';

import type { LibraryRepository } from '../repo/libraryRepository';
import type { RootFolder } from '../storage/localStore';
import { Icon } from '../ui/Icon';

type Crumb = { id: string; name: string };

export function FolderPicker({
  repo,
  onPick,
  onClose,
}: {
  repo: LibraryRepository;
  onPick: (folder: RootFolder) => void;
  onClose: () => void;
}) {
  const [trail, setTrail] = useState<Crumb[]>([{ id: 'root', name: 'Meu Drive' }]);
  const [folders, setFolders] = useState<Crumb[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const here = trail[trail.length - 1];

  useEffect(() => {
    let alive = true;
    setFolders(null);
    setError(null);
    repo
      .browseFolders(here.id)
      .then((f) => alive && setFolders(f))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [repo, here.id]);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label="Escolher pasta" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-bar">
          {trail.length > 1 ? (
            <button className="bar-button" onClick={() => setTrail((t) => t.slice(0, -1))}>
              <Icon name="chevron-left" />
              <span className="bar-button-label">{trail[trail.length - 2].name}</span>
            </button>
          ) : (
            <button className="text-button" onClick={onClose}>
              Cancelar
            </button>
          )}
          <div className="sheet-title">{here.name}</div>
          <span className="bar-spacer" />
        </div>

        <div className="sheet-body">
          {error && <p className="error-text">{error}</p>}
          {!folders && !error && (
            <div className="center-message small">
              <div className="spinner" />
            </div>
          )}
          {folders && folders.length === 0 && <p className="muted pad">Nenhuma subpasta aqui.</p>}
          {folders && folders.length > 0 && (
            <ul className="group">
              {folders.map((f) => (
                <li key={f.id}>
                  <button className="row" onClick={() => setTrail((t) => [...t, f])}>
                    <span className="row-icon folder">
                      <Icon name="folder" />
                    </span>
                    <span className="row-title">{f.name}</span>
                    <Icon name="chevron-right" size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="sheet-footer">
          {here.id === 'root' ? (
            <p className="muted">Entre na pasta que quer adicionar.</p>
          ) : (
            <button className="primary-button" onClick={() => onPick({ id: here.id, name: here.name })}>
              Adicionar “{here.name}”
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
