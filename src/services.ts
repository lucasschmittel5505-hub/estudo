import { getAccessToken } from './auth/googleAuth';
import { HttpDriveClient } from './drive/driveClient';
import { LibraryRepository } from './repo/libraryRepository';
import { LocalStore } from './storage/localStore';
import { SaveService } from './sync/saveService';

export type Services = {
  store: LocalStore;
  repo: LibraryRepository;
  saver: SaveService;
};

export async function createServices(): Promise<Services> {
  const store = await LocalStore.open();
  const drive = new HttpDriveClient(getAccessToken);
  const repo = new LibraryRepository(drive, store);
  // A gravação no PDF roda em segundo plano (Web Worker), sem travar a tela.
  const saver = new SaveService(drive, store, repo.guard, async (pdf, annotations, mode) =>
    (await import('./workers/pdfWorkerClient')).writeInWorker(pdf, annotations, mode),
  );
  return { store, repo, saver };
}
