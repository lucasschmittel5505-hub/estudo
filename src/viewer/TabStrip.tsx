/** Abas dos PDFs abertos e o botão que abre outro ao lado. */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

import { bare, byName, toItem } from '../library/model';
import type { Services } from '../services';
import { threadOf, useSettings } from '../settings/settings';
import { tabNames, type OpenTab } from '../tabs';
import { Icon } from '../ui/Icon';
import { anchorOf, Popover, type Anchor } from '../ui/Popover';
import { canOpen, useOffline, useSyncState } from '../ui/useSync';

export type TabActions = {
  tabs: OpenTab[];
  currentId: string;
  onSwitch: (tab: OpenTab) => void;
  onCloseTab: (id: string) => void;
};

/** Trocar de PDF remonta o leitor: a fila de abas continua rolada onde estava. */
let scrolled = 0;

export function TabStrip({ tabs, currentId, onSwitch, onCloseTab, narrow }: TabActions & { narrow: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const settings = useSettings();
  useLayoutEffect(() => {
    const el = ref.current;
    const on = el?.querySelector<HTMLElement>('.tab.on');
    if (!el || !on) return;
    const start = on.offsetLeft - el.offsetLeft;
    el.scrollLeft = Math.min(start, Math.max(scrolled, start + on.offsetWidth - el.clientWidth));
  }, [currentId, tabs.length]);

  // No iPhone, um PDF só aparece como título: a faixa é estreita.
  if (tabs.length < 2 && narrow) return <span className="editor-title">{bare(tabs[0]?.entry.name ?? '')}</span>;
  const short = tabNames(tabs.map((t) => bare(t.entry.name)));
  return (
    <div ref={ref} className="tabs" role="group" aria-label="PDFs abertos" onScroll={(e) => (scrolled = e.currentTarget.scrollLeft)}>
      {tabs.map((t, i) => {
        const on = t.entry.id === currentId;
        const name = bare(t.entry.name);
        return (
          <div key={t.entry.id} className={on ? 'tab on' : 'tab'} style={{ '--thread': threadOf(settings, t.entry.parentId) } as CSSProperties}>
            <button className="tab-name" aria-current={on || undefined} aria-label={name} onClick={() => !on && onSwitch(t)}>
              <span className="ellipsis">{short[i]}</span>
            </button>
            <button className="tab-close" onClick={() => onCloseTab(t.entry.id)} aria-label={`Fechar ${name}`}>
              <Icon name="close" size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

type OpenOtherProps = { services: Services; current: OpenTab; tabs: OpenTab[]; onSwitch: (tab: OpenTab) => void; onLibrary: () => void };

/** Abre outro PDF sem sair da leitura: os da mesma pasta e os últimos abertos. */
export function OpenOther({ services, current, tabs, onSwitch, onLibrary }: OpenOtherProps) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  return (
    <>
      <button className="icon-button" onClick={(e) => setAnchor(anchorOf(e.currentTarget))} aria-label="Abrir outro PDF">
        <Icon name="plus" size={22} />
      </button>
      {anchor && <OtherList {...{ services, current, tabs, onSwitch, onLibrary, anchor }} onClose={() => setAnchor(null)} />}
    </>
  );
}

function OtherList({ services, current, tabs, onSwitch, onLibrary, anchor, onClose }: OpenOtherProps & { anchor: Anchor; onClose: () => void }) {
  const { repo, store, sync } = services;
  const state = useSyncState(sync);
  const kept = useOffline(services);
  const [lists, setLists] = useState<{ here: OpenTab[]; recent: OpenTab[] } | null>(null);

  useEffect(() => {
    let alive = true;
    const { entry, ctx } = current;
    void Promise.all([repo.listCached(entry.parentId).catch(() => null), store.getRecents().catch(() => [])]).then(([list, recents]) => {
      if (!alive) return;
      const open = new Set(tabs.map((t) => t.entry.id));
      const here = (list ?? []).flatMap((e) => (e.kind === 'pdf' && !open.has(e.id) ? [{ entry: e, ctx }] : [])).sort((a, b) => byName(a.entry, b.entry));
      const shown = new Set([...open, ...here.map((t) => t.entry.id)]);
      setLists({ here, recent: recents.filter((r) => !shown.has(r.id)).slice(0, 6).map(toItem) });
    });
    return () => {
      alive = false;
    };
  }, [repo, store, current, tabs]);

  if (!lists) return null;
  const section = (title: string, items: OpenTab[]) =>
    items.length > 0 && (
      <section>
        <h2>{title}</h2>
        {items.map((t) => (
          <button
            key={t.entry.id}
            className="menu-item"
            disabled={!canOpen(t.entry.id, state, kept)}
            onClick={() => {
              onClose();
              onSwitch(t);
            }}
          >
            <span className="ellipsis">{bare(t.entry.name)}</span>
          </button>
        ))}
      </section>
    );
  return (
    <Popover anchor={anchor} onClose={onClose} className="menu open-other" label="Abrir outro PDF">
      <div className="open-list">
        {section('Nesta pasta', lists.here)}
        {section('Abertos por último', lists.recent)}
      </div>
      {lists.here.length + lists.recent.length > 0 && <div className="menu-divider" />}
      <button
        className="menu-item"
        onClick={() => {
          onClose();
          onLibrary();
        }}
      >
        <Icon name="folder" size={18} />
        <span>Procurar na biblioteca</span>
      </button>
    </Popover>
  );
}
