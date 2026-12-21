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
  const saver = new SaveService(drive, store, repo.guard);
  return { store, repo, saver };
}
