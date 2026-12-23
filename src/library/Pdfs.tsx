/** Os PDFs da biblioteca, em capas ou em lista. */
import { useEffect, useState, type CSSProperties } from 'react';

import type { LibraryRepository } from '../repo/libraryRepository';
import { threadOf } from '../settings/settings';
import type { OfflineFileState } from '../sync/contracts';
import { Icon } from '../ui/Icon';
import { openCover } from '../ui/openCover';
import { anchorOf, Menu, type Anchor, type MenuItem } from '../ui/Popover';
import { DEVICE, fileState } from '../ui/useSync';
import { bare, soft, when, type Item, type PdfEntry } from './model';
import { NotebookCover } from './NotebookCover';
import type { ShelfContext } from './shelf';
import { SPRIG } from './sprig';

export function Pdfs({ shelf, items }: { shelf: ShelfContext; items: Item[] }) {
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
export function Mark({ state }: { state: OfflineFileState }) {
  if (state === 'none') return null;
  return (
    <span className={state === 'ready' ? 'mark ready' : 'mark'} role="img" aria-label={state === 'ready' ? `Guardado no ${DEVICE}` : 'Baixando'}>
      <Icon name={state === 'ready' ? 'on-device' : 'download'} size={15} />
    </span>
  );
}

function PdfItem({ shelf, item, list }: { shelf: ShelfContext; item: Item; list?: boolean }) {
  const { entry } = item;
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

  const items: (MenuItem | 'divider')[] = [{ label: fav ? 'Tirar dos favoritos' : 'Favoritar', icon: 'star', onSelect: () => shelf.toggleFavorite(item) }];
  items.push({ label: 'Renomear', icon: 'pen', onSelect: () => shelf.ask({ kind: 'rename', target: { kind: 'pdf', id: entry.id, name }, parentId: entry.parentId }) });
  const byFolder = !!kept.folders[entry.parentId];
  if (kept.pinnedFiles.has(entry.id)) items.push({ label: `Não guardar no ${DEVICE}`, icon: 'close', onSelect: () => void offline.unpinFile(entry.id) });
  else if (byFolder) items.push({ label: 'Guardado com a pasta', icon: 'on-device', disabled: true, onSelect: () => undefined });
  else items.push({ label: `Guardar no ${DEVICE}`, icon: 'on-device', onSelect: () => void offline.pinFile({ id: entry.id, name: entry.name }) });

  return (
    <div className={`${list ? 'pdf-row' : 'pdf-card'}${shelf.canOpen(entry.id) ? '' : ' away'}`}>
      <button
        className="pdf-open"
        onClick={(e) => {
          // Primeiro abre; a animação é só um enfeite.
          shelf.open(item);
          if (shelf.canOpen(entry.id)) openCover(e.currentTarget.querySelector<HTMLElement>('.cover'), { night: shelf.settings.nightPaper && !entry.book, barOnTop: shelf.settings.toolbarDock.startsWith('top') });
        }}
      >
        <span className="cover" style={{ '--thread': threadOf(shelf.settings, entry.parentId) } as CSSProperties}>
          {entry.book ? <NotebookCover color={entry.book} title={name} /> : <Cover repo={shelf.repo} entry={entry} />}
          {!entry.book && !!view?.page && !!view.pageCount && <Ribbon at={view.page / (view.pageCount - 1)} />}
        </span>
        <span className="caption">
          <span className="pdf-name">{soft(name)}</span>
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

/** Fita marcadora: desce pela capa conforme a leitura e encontra o fio da pasta no fim. */
const Ribbon = ({ at }: { at: number }) => <span className="ribbon" style={{ height: `${Math.round(12 + 88 * Math.min(1, at))}%` }} />;

/**
 * A capa é a primeira página: a guardada no aparelho, ou a do Drive (cujo endereço
 * expira). Sem nenhuma das duas, uma folha com o raminho: o nome já está embaixo.
 */
function Cover({ repo, entry }: { repo: LibraryRepository; entry: PdfEntry }) {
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
  if (!src || failed === src)
    return (
      <svg className="blank-page" viewBox="0 0 120 170" aria-hidden="true">
        <path d={SPRIG} transform="translate(0 80)" />
      </svg>
    );
  return <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(src)} />;
}
