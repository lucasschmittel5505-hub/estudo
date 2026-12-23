import {
  accountKnown,
  getAccessToken,
  googleReachable,
  invalidateToken,
  rememberAccount,
  startLogin,
} from './auth/googleAuth';
import type { DriveClient } from './drive/driveClient';
import { HttpDriveClient } from './drive/driveClient';
import { LibraryRepository } from './repo/libraryRepository';
import { LocalStore } from './storage/localStore';
import { OfflineManager } from './sync/offlineManager';
import { SaveService, type PdfEngine } from './sync/saveService';
import { markLeaving } from './sync/resume';
import { SyncManager } from './sync/syncManager';

export type Services = {
  store: LocalStore;
  repo: LibraryRepository;
  saver: SaveService;
  sync: SyncManager;
  offline: OfflineManager;
};

/** A leitura e a gravação no PDF rodam em segundo plano (Web Worker), sem travar a tela. */
const engine: PdfEngine = {
  apply: async (pdf, upserts, deletes, sheets) => (await import('./workers/pdfWorkerClient')).applyInWorker(pdf, upserts, deletes, sheets),
  extract: async (pdf) => (await import('./workers/pdfWorkerClient')).extractInWorker(pdf),
};

/** Monta as peças do app em volta de um Drive (o de verdade ou o da demonstração). */
export async function buildServices(
  drive: DriveClient,
  store: LocalStore,
  auth: { isConnected: () => boolean; login: () => Promise<string | null>; isOnline?: () => boolean },
): Promise<Services> {
  const repo = new LibraryRepository(drive, store);
  const saver = new SaveService(drive, store, repo.guard, engine);
  const offline = await OfflineManager.create(store, repo);
  const sync = new SyncManager({ store, saver, offline, ...auth });
  return { store, repo, saver, sync, offline };
}

export async function createServices(): Promise<Services> {
  const drive = new HttpDriveClient(getAccessToken, invalidateToken);
  const services = await buildServices(drive, await LocalStore.open(), {
    isConnected: () => getAccessToken() !== null,
    login: async () => {
      if (!(await googleReachable())) return 'Não foi possível falar com o Google. Verifique a internet e tente de novo.';
      markLeaving();
      startLogin();
      return null;
    },
  });
  if (getAccessToken() && !accountKnown()) {
    void drive.accountEmail().then((email) => email && rememberAccount(email), () => undefined);
  }
  return services;
}
