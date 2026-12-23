/** Guardar uma pasta inteira no aparelho, para usar sem internet: a linha sob o título e a marca. */
import { useState } from 'react';

import { Icon } from '../ui/Icon';
import { anchorOf, Popover, type Anchor } from '../ui/Popover';
import { DEVICE, formatBytes } from '../ui/useSync';
import { last, type Crumb } from './model';
import type { ShelfContext } from './shelf';

const keptAbove = ({ kept }: ShelfContext, trail: Crumb[]) => trail.slice(0, -1).some((c) => kept.pinnedFolders.has(c.id));

/** Marca pequena numa pasta: guardada por inteiro, ou quanto falta. */
export function FolderMark({ shelf, id }: { shelf: ShelfContext; id: string }) {
  const p = shelf.kept.folders[id];
  if (!p) return null;
  const done = p.known && p.ready === p.total;
  return (
    <span className="mark" role="img" aria-label={done ? `Guardada no ${DEVICE}` : `Guardando no ${DEVICE}`}>
      <Icon name={done ? 'on-device' : 'download'} size={15} />
    </span>
  );
}

export function KeepLine({ shelf, trail }: { shelf: ShelfContext; trail: Crumb[] }) {
  const { kept, offline, live } = shelf;
  const [detail, setDetail] = useState<Anchor | null>(null);
  const here = last(trail);
  const above = keptAbove(shelf, trail);
  const p = kept.folders[here.id];

  if (!above && !kept.pinnedFolders.has(here.id))
    return (
      <button className="keep-line" onClick={() => void offline.pinFolder(here)}>
        <Icon name="download" size={18} />
        Guardar no {DEVICE} para usar sem internet
      </button>
    );

  const done = !!p?.known && p.ready === p.total;
  const count = p?.total ? `${p.ready} de ${p.total}` : '';
  const text = done ? `Guardada no ${DEVICE}` : live ? `Guardando ${count}`.trim() : `${count ? `${count} no ${DEVICE}. O` : 'O'} resto vem com a internet`;
  return (
    <>
      <button className={done ? 'keep-line' : 'keep-line going'} onClick={(e) => setDetail(anchorOf(e.currentTarget))} aria-haspopup="dialog">
        <Icon name={done ? 'on-device' : 'download'} size={18} />
        <span role="status">{text}</span>
        {!done && <span className="keep-bar" aria-hidden="true"><span style={{ transform: `scaleX(${p?.total ? p.ready / p.total : 0})` }} /></span>}
      </button>
      {detail && (
        <Popover anchor={detail} onClose={() => setDetail(null)} className="note" label="Pasta guardada">
          <p>
            {done
              ? `Tudo nesta pasta abre sem internet${p.bytes > 1e6 ? ` e ocupa ${formatBytes(p.bytes)}` : ''}.`
              : 'Os PDFs estão sendo baixados, dos menores para os maiores. Pode continuar usando o app.'}
          </p>
          <p className="muted">O que mudar no Google Drive chega aqui sozinho, e o que você anotar vai para lá quando houver internet.</p>
          {above ? (
            <p className="muted">Ela é guardada junto com a pasta de cima.</p>
          ) : (
            <button
              className="button"
              onClick={() => {
                setDetail(null);
                void offline.unpinFolder(here.id);
              }}
            >
              Não guardar mais
            </button>
          )}
        </Popover>
      )}
    </>
  );
}
