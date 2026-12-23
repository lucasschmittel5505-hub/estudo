/** As pastas da biblioteca: o desenho, a grade e as opções de cada uma. */
import { useEffect, useState } from 'react';

import { FOLDER_COLOR } from '../settings/settings';
import { Icon } from '../ui/Icon';
import { anchorOf, Menu, type Anchor, type MenuItem } from '../ui/Popover';
import { useHold } from '../ui/useHold';
import { DEVICE } from '../ui/useSync';
import { fillLists, useListsVersion, listOf } from './lists';
import { countOf, last, soft, type Crumb } from './model';
import { FolderMark } from './Keep';
import type { ShelfContext } from './shelf';
import { plantOf, plantPath, type Plant } from './plants';

/** Pasta de pano tingido, com a planta da matéria gravada no canto e o ícone escolhido. */
export function FolderArt({ color = FOLDER_COLOR, icon, plant, empty }: { color?: string; icon?: string; plant: Plant; empty?: boolean }) {
  return (
    <span className="folder-art" style={{ color }}>
      <svg viewBox="2 3 116 82" aria-hidden="true">
        <path className="folder-back" d="M2 10a7 7 0 017-7h29a7 7 0 015 2l7 7h61a7 7 0 017 7v40H2z" />
        {!empty && <path className="folder-paper" d="M9 18h102v30H9z" />}
        <path fill="currentColor" d="M2 31a7 7 0 017-7h102a7 7 0 017 7v47a7 7 0 01-7 7H9a7 7 0 01-7-7z" />
        <path className="folder-sprig" d={plantPath(plant)} />
      </svg>
      {icon && (
        <span className="folder-icon">
          <Icon name={icon} size={24} />
        </span>
      )}
    </span>
  );
}

/** Pasta pequena, para listas e a barra lateral. */
export function FolderGlyph({ shelf, id, size = 22 }: { shelf: ShelfContext; id: string; size?: number }) {
  return (
    <span className="folder-glyph" style={{ color: shelf.settings.folderColors[id] ?? FOLDER_COLOR }}>
      <Icon name="folder" size={size} fill />
    </span>
  );
}

type Items = (MenuItem | 'divider')[];

type FolderMenuProps = { shelf: ShelfContext; trail: Crumb[]; anchor: Anchor; onClose: () => void; more?: Items };

export function FolderMenu({ shelf, trail, anchor, onClose, more = [] }: FolderMenuProps) {
  const { offline, kept, removeRoot, ask } = shelf;
  const here = last(trail);
  const items: Items = [
    { label: 'Renomear', icon: 'pen', onSelect: () => ask({ kind: 'rename', target: { kind: 'folder', ...here }, parentId: trail[trail.length - 2]?.id }) },
    { label: 'Aparência', icon: 'palette', onSelect: () => ask({ kind: 'style', folder: here }) },
    // Com "more", é o menu do cabeçalho, que já tem o botão "Novo" ao lado.
    ...(more.length ? [] : [
          { label: 'Novo caderno aqui dentro', icon: 'notebook', onSelect: () => ask({ kind: 'notebook', parent: trail }) },
          { label: 'Nova pasta aqui dentro', icon: 'folder-plus', onSelect: () => ask({ kind: 'new', parent: trail }) },
        ]),
    'divider',
  ];
  if (trail.slice(0, -1).some((c) => kept.pinnedFolders.has(c.id)))
    items.push({ label: 'Guardada com a pasta de cima', icon: 'on-device', disabled: true, onSelect: () => undefined });
  else if (kept.pinnedFolders.has(here.id)) items.push({ label: `Não guardar no ${DEVICE}`, icon: 'close', onSelect: () => void offline.unpinFolder(here.id) });
  else items.push({ label: `Guardar no ${DEVICE}`, icon: 'on-device', onSelect: () => void offline.pinFolder(here) });
  if (trail.length === 1) items.push({ label: 'Tirar do app', icon: 'minus', danger: true, onSelect: () => removeRoot(here.id) });
  return <Menu anchor={anchor} onClose={onClose} label="Opções da pasta" items={[...items, ...more]} />;
}

type FoldersProps = { shelf: ShelfContext; trails: Crumb[][]; onOpen: (trail: Crumb[]) => void };

export function Folders({ shelf, trails, onOpen }: FoldersProps) {
  const [menu, setMenu] = useState<{ anchor: Anchor; trail: Crumb[] } | null>(null);
  const { repo, live } = shelf;
  const ids = trails.map((t) => last(t).id).join(' ');
  useListsVersion();
  useEffect(() => fillLists(repo, ids.split(' ').filter(Boolean), live), [repo, ids, live]);
  if (!trails.length) return null;
  const list = shelf.settings.libraryView === 'list';
  return (
    <ul className={list ? 'folders rows' : 'folders tiles'}>
      {trails.map((trail) => (
        <Folder key={last(trail).id} shelf={shelf} trail={trail} list={list} onOpen={onOpen} onMenu={(anchor) => setMenu({ anchor, trail })} />
      ))}
      {menu && <FolderMenu shelf={shelf} trail={menu.trail} anchor={menu.anchor} onClose={() => setMenu(null)} />}
    </ul>
  );
}

type FolderProps = { shelf: ShelfContext; trail: Crumb[]; list: boolean; onOpen: (trail: Crumb[]) => void; onMenu: (a: Anchor) => void };

function Folder({ shelf, trail, list, onOpen, onMenu }: FolderProps) {
  const { id, name } = last(trail);
  const hold = useHold((el) => onMenu(anchorOf(el)));
  const inside = listOf(id);
  const { folderColors, folderIcons, folderPlants } = shelf.settings;
  return (
    <li className={list ? 'folder-row' : 'folder-tile'}>
      <button className="folder-open" {...hold} onClick={() => onOpen(trail)}>
        <FolderArt color={folderColors[id]} icon={folderIcons[id]} plant={plantOf(folderPlants, { id, name })} empty={inside?.length === 0} />
        <span className="folder-text">
          <span className="folder-name">{soft(name)}</span>
          <span className="folder-count">
            <FolderMark shelf={shelf} id={id} />
            {inside && countOf(inside)}
          </span>
        </span>
      </button>
      <button className="more-button" onClick={(e) => onMenu(anchorOf(e.currentTarget))} aria-label={`Opções de ${name}`}>
        <Icon name="dots" size={18} />
      </button>
    </li>
  );
}
