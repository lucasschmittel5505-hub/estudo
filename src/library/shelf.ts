/** O que todas as capas, pastas e menus da biblioteca precisam saber. */
import type { LibraryRepository } from '../repo/libraryRepository';
import type { Settings } from '../settings/settings';
import type { ViewState } from '../storage/localStore';
import type { OfflineLibrary, OfflineSnapshot } from '../sync/contracts';
import type { Crumb, Item } from './model';

/** Janelas da biblioteca. */
export type Dialog =
  | { kind: 'new' | 'notebook'; parent: Crumb[] }
  | { kind: 'rename'; target: { kind: 'folder' | 'pdf'; id: string; name: string }; parentId?: string }
  | { kind: 'style'; folder: Crumb };

/** O que dá para fazer. As funções não mudam enquanto a biblioteca está aberta. */
export type ShelfActions = {
  open: (item: Item) => void;
  toggleFavorite: (item: Item) => void;
  removeRoot: (id: string) => void;
  /** Envia o que falta e busca o que mudou. */
  syncNow: () => void;
  addFromDrive: () => void;
  /** Abre uma janela. As que mudam o Drive só abrem com internet e conta ligada. */
  ask: (dialog: Dialog) => void;
};

export type ShelfContext = ShelfActions & {
  repo: LibraryRepository;
  views: Record<string, ViewState>;
  favoriteIds: Set<string>;
  pendingIds: Set<string>;
  settings: Settings;
  kept: OfflineSnapshot;
  offline: OfflineLibrary;
  canOpen: (id: string) => boolean;
  /** Dá para perguntar ao Drive agora. */
  live: boolean;
  /** Existe quando a barra lateral está fechada. */
  openSidebar?: () => void;
};
