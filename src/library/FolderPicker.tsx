/** Janela para escolher uma pasta do Google Drive e adicioná-la ao app. */
import { useEffect, useState } from 'react';

import type { LibraryRepository } from '../repo/libraryRepository';
import type { RootFolder } from '../storage/localStore';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';

type Crumb = { id: string; name: string };

export function FolderPicker({ repo, onPick, onClose }: { repo: LibraryRepository; onPick: (folder: RootFolder) => void; onClose: () => void }) {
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
    <Sheet
      title={here.name}
      onClose={onClose}
      left={
        trail.length > 1 && (
          <button className="icon-button" onClick={() => setTrail((t) => t.slice(0, -1))} aria-label={`Voltar para ${trail[trail.length - 2].name}`}>
            <Icon name="chevron-left" size={22} />
          </button>
        )
      }
      right={
        <button className="text-button" onClick={onClose}>
          Cancelar
        </button>
      }
      footer={
        here.id === 'root' ? (
          <p className="muted">Entre na pasta que quer adicionar.</p>
        ) : (
          <button className="button primary" onClick={() => onPick({ id: here.id, name: here.name })}>
            <span className="ellipsis">Adicionar “{here.name}”</span>
          </button>
        )
      }
    >
      {error && <p className="error-text">{error}</p>}
      {!folders && !error && <div className="spinner" />}
      {folders?.length === 0 && <p className="muted">Nenhuma subpasta aqui.</p>}
      {folders?.map((f) => (
        <button key={f.id} className="row" onClick={() => setTrail((t) => [...t, f])}>
          <Icon name="folder" />
          <span className="row-title">{f.name}</span>
          <Icon name="chevron-right" size={16} />
        </button>
      ))}
    </Sheet>
  );
}
