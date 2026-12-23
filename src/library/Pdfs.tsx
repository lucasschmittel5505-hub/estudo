/** Os PDFs da biblioteca, em capas ou em lista. */
import { memo, useEffect, useState, type CSSProperties } from 'react';

import type { LibraryRepository } from '../repo/libraryRepository';
import { threadOf } from '../settings/settings';
import type { ViewState } from '../storage/localStore';
import type { OfflineFileState, OfflineLibrary } from '../sync/contracts';
import { Icon } from '../ui/Icon';
import { openCover } from '../ui/openCover';
import { anchorOf, Menu, type Anchor, type MenuItem } from '../ui/Popover';
import { DEVICE, fileState } from '../ui/useSync';
import { bare, soft, when, type Item, type PdfEntry } from './model';
import { NotebookCover } from './NotebookCover';
import type { ShelfActions, ShelfContext } from './shelf';
import { SPRIG } from './sprig';

export function Pdfs({ shelf, items }: { shelf: ShelfContext; items: Item[] }) {
  if (!items.length) return null;
  const { settings, kept } = shelf;
  const list = settings.libraryView === 'list';
  return (
    <div className={list ? 'rows' : 'shelf'}>
      {items.map((item) => {
        const { id, parentId } = item.entry;
        return (
          <PdfItem
            key={id}
            item={item}
            list={list}
            repo={shelf.repo}
            offline={shelf.offline}
            open={shelf.open}
            toggleFavorite={shelf.toggleFavorite}
            ask={shelf.ask}
            view={shelf.views[id]}
            fav={shelf.favoriteIds.has(id)}
            waiting={shelf.pendingIds.has(id)}
            state={fileState(id, kept)}
            pinned={kept.pinnedFiles.has(id)}
            byFolder={!!kept.folders[parentId]}
            away={!shelf.canOpen(id)}
            thread={threadOf(settings, parentId)}
            night={settings.nightPaper}
            barOnTop={settings.toolbarDock.startsWith('top')}
          />
        );
      })}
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

type ItemProps = Pick<ShelfActions, 'open' | 'toggleFavorite' | 'ask'> & {
  item: Item;
  list: boolean;
  repo: LibraryRepository;
  offline: OfflineLibrary;
  view?: ViewState;
  fav: boolean;
  /** Há anotações dele esperando para ir ao Drive. */
  waiting: boolean;
  state: OfflineFileState;
  pinned: boolean;
  byFolder: boolean;
  /** Não dá para abrir agora. */
  away: boolean;
  thread: string;
  night: boolean;
  barOnTop: boolean;
};

const equal = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
/** As listas são refeitas a cada desenho da biblioteca: vale o conteúdo, e não o objeto. */
const same = ({ item, view, ...a }: ItemProps, { item: item2, view: view2, ...b }: ItemProps) =>
  (Object.keys(a) as (keyof typeof a)[]).every((k) => a[k] === b[k]) && equal(item, item2) && equal(view, view2);

const PdfItem = memo(function PdfItem({ item, list, repo, offline, open, toggleFavorite, ask, view, fav, waiting, state, pinned, byFolder, away, thread, night, barOnTop }: ItemProps) {
  const { entry } = item;
  const [menu, setMenu] = useState<Anchor | null>(null);
  const name = bare(entry.name);

  const meta =
    state === 'downloading'
      ? 'Baixando'
      : waiting
        ? 'Para enviar'
        : view?.pageCount
          ? `Página ${view.page + 1} de ${view.pageCount}`
          : `Alterado ${when(entry.modifiedTime)}`;

  const items: (MenuItem | 'divider')[] = [{ label: fav ? 'Tirar dos favoritos' : 'Favoritar', icon: 'star', onSelect: () => toggleFavorite(item) }];
  items.push({ label: 'Renomear', icon: 'pen', onSelect: () => ask({ kind: 'rename', target: { kind: 'pdf', id: entry.id, name }, parentId: entry.parentId }) });
  if (pinned) items.push({ label: `Não guardar no ${DEVICE}`, icon: 'close', onSelect: () => void offline.unpinFile(entry.id) });
  else if (byFolder) items.push({ label: 'Guardado com a pasta', icon: 'on-device', disabled: true, onSelect: () => undefined });
  else items.push({ label: `Guardar no ${DEVICE}`, icon: 'on-device', onSelect: () => void offline.pinFile({ id: entry.id, name: entry.name }) });

  return (
    <div className={`${list ? 'pdf-row' : 'pdf-card'}${away ? ' away' : ''}`}>
      <button
        className="pdf-open"
        onClick={(e) => {
          // Primeiro abre; a animação é só um enfeite.
          open(item);
          if (!away) openCover(e.currentTarget.querySelector<HTMLElement>('.cover'), { night: night && !entry.book, barOnTop });
        }}
      >
        <span className="cover" style={{ '--thread': thread } as CSSProperties}>
          {entry.book ? <NotebookCover color={entry.book} title={name} /> : <Cover repo={repo} entry={entry} />}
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
}, same);

/** Fita marcadora: desce pela capa conforme a leitura e encontra o fio da pasta no fim. */
const Ribbon = ({ at }: { at: number }) => <span className="ribbon" style={{ height: `${Math.round(12 + 88 * Math.min(1, at))}%` }} />;

/**
 * A capa é a primeira página: a guardada no aparelho, ou a do Drive (cujo endereço
 * expira). Sem nenhuma das duas, uma folha com o raminho: o nome já está embaixo.
 */
function Cover({ repo, entry }: { repo: LibraryRepository; entry: PdfEntry }) {
  const { id } = entry;
  const [saved, setSaved] = useState(() => repo.knownThumb(id));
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
