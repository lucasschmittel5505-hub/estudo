/** Barra lateral: os lugares da biblioteca e as pastas, sempre a um toque. */
import { useEffect } from 'react';

import { useBackStep } from '../backGesture';
import type { RootFolder } from '../storage/localStore';
import { Icon } from '../ui/Icon';
import initial from '../ui/acanto.svg';
import { listOf, loadCached, useListsVersion } from './lists';
import { byName, last, soft, type Crumb, type Place } from './model';
import { FolderGlyph } from './Folders';
import type { ShelfContext } from './shelf';

type Props = {
  shelf: ShelfContext;
  roots: RootFolder[];
  place: Place;
  /** Por cima da biblioteca (iPhone): fecha ao escolher ou tocar fora. */
  over: boolean;
  onPlace: (p: Place) => void;
  onSettings: () => void;
  onClose: () => void;
};

export function Sidebar({ shelf, roots, place, over, onPlace, onSettings, onClose }: Props) {
  const { repo } = shelf;
  useBackStep(onClose, over);
  const trail = place.view === 'folder' ? place.trail : [];
  // Com uma pasta só no app, ela é o próprio início: aqui vão direto as de dentro.
  const single = roots.length === 1;
  const openRoot = single ? roots[0] : roots.find((r) => r.id === trail[0]?.id);
  useListsVersion();
  useEffect(() => {
    if (openRoot && !listOf(openRoot.id)) void loadCached(repo, openRoot.id);
  }, [repo, openRoot]);

  const go = (to: Place) => {
    onPlace(to);
    if (over) onClose();
  };
  const spot = (view: 'home' | 'recent' | 'favorites', icon: string, label: string) => (
    <button className="side-row" aria-current={place.view === view || (view === 'home' && single && trail.length === 1) ? 'page' : undefined} onClick={() => go({ view })}>
      <Icon name={icon} size={21} />
      <span className="ellipsis">{label}</span>
    </button>
  );
  const folder = (to: Crumb[], inner = false) => {
    const { id, name } = last(to);
    const here = trail.length > 0 && (last(trail).id === id || (to.length === 2 && trail[1]?.id === id));
    return (
      <li key={id}>
        <button className={inner ? 'side-row inner' : 'side-row'} aria-current={here ? 'page' : undefined} onClick={() => go({ view: 'folder', trail: to, fromHome: single })}>
          <FolderGlyph shelf={shelf} id={id} />
          <span className="ellipsis">{soft(name)}</span>
        </button>
      </li>
    );
  };
  const within = (root: RootFolder) =>
    (listOf(root.id) ?? [])
      .filter((e) => e.kind === 'folder')
      .sort(byName)
      .map((e) => folder([root, { id: e.id, name: e.name }], !single));

  return (
    <>
      {over && <div className="side-scrim" onClick={onClose} />}
      <nav className={over ? 'side over' : 'side'} aria-label="Biblioteca">
        <div className="side-top">
          <img src={initial} alt="" width={30} height={30} />
          <span className="side-brand">Acanto</span>
          <button className="icon-button" onClick={onClose} aria-label="Fechar a barra lateral">
            <Icon name="panel" size={22} />
          </button>
        </div>
        <div className="side-scroll">
          {spot('home', 'home', 'Início')}
          {spot('recent', 'clock', 'Recentes')}
          {spot('favorites', 'star', 'Favoritos')}
          {roots.length > 0 && (
            <>
              <h2 className="side-head">Pastas</h2>
              <ul>{single ? within(roots[0]) : roots.flatMap((r) => [folder([r]), ...(r === openRoot ? within(r) : [])])}</ul>
            </>
          )}
        </div>
        <button className="side-row side-end" onClick={onSettings}>
          <Icon name="settings" size={21} />
          Ajustes
        </button>
      </nav>
    </>
  );
}
