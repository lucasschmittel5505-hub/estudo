/** Ligação das telas com o estado da sincronização e dos PDFs guardados no aparelho. */
import { useSyncExternalStore } from 'react';

import type { OfflineFileState, OfflineLibrary, OfflineSnapshot, SyncState, SyncStatus } from '../sync/contracts';

/** O nome do aparelho nas frases ("Salvo no iPad"). */
export const DEVICE = /iPhone/.test(navigator.userAgent) ? 'iPhone' : 'iPad';

type Source = { sync?: SyncStatus; offline?: OfflineLibrary };

const never = () => () => undefined;
const NO_SYNC: SyncState = { online: true, connected: true, busy: false, pendingCount: 0, lastSyncAt: null, problem: null };
const NO_OFFLINE: OfflineSnapshot = { files: {}, pinnedFiles: new Set(), pinnedFolders: new Set(), bytes: 0 };

export function useSyncState({ sync }: Source): SyncState {
  return useSyncExternalStore(sync ? (fn) => sync.subscribe(fn) : never, () => sync?.getState() ?? NO_SYNC);
}

export function useOffline({ offline }: Source): OfflineSnapshot {
  return useSyncExternalStore(offline ? (fn) => offline.subscribe(fn) : never, () => offline?.getSnapshot() ?? NO_OFFLINE);
}

/** Dá para abrir agora? Com internet sempre; sem internet, só o que está guardado. */
export function canOpen(id: string, state: SyncState, snapshot: OfflineSnapshot): boolean {
  return state.online || fileState(id, snapshot) === 'ready';
}

export function fileState(id: string, snapshot: OfflineSnapshot): OfflineFileState {
  return snapshot.files[id] ?? 'none';
}

export function formatBytes(bytes: number): string {
  const mb = bytes / 1_048_576;
  if (mb >= 1000) return `${(mb / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`;
  return `${Math.round(mb).toLocaleString('pt-BR')} MB`;
}
