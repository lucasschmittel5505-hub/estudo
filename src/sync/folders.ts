/** Tirar uma pasta do app (ou trazê-la de volta) sem deixar anotações presas no aparelho. */
import type { Services } from '../services';
import type { PendingSave } from '../storage/localStore';
import { errorKind, friendlyMessage } from './errors';

type Parts = Pick<Services, 'repo' | 'store' | 'saver' | 'offline'>;

/**
 * Tira a pasta do app, enviando antes o que falta dela: depois, a trava de pastas não
 * deixaria mais. Se não der para enviar, a pasta fica e a resposta explica por quê.
 */
export async function removeFolder({ repo, store, saver, offline }: Parts, folderId: string): Promise<string | null> {
  const left = (await store.getRoots()).map((r) => r.id).filter((id) => id !== folderId);
  // Um PDF pode estar também dentro de outra pasta escolhida; na dúvida, conta como desta.
  const staysInside = async (id: string) => (await repo.guard.isInsideLocally(id, left)) === true;

  for (const id of await store.pendingIds()) {
    if ((await staysInside(id)) || (await repo.guard.isInsideLocally(id, [folderId])) === false) continue;
    const res = await saver.flush(id);
    if (!(await store.getPending(id))) continue;
    const kind = res.kind === 'error' ? errorKind(res.error) : 'retry';
    // Já estava fora de todas as pastas: tirar esta não muda nada para ele.
    if (res.kind === 'error' && res.error.name === 'OutOfScopeError') continue;
    if (res.kind === 'error' && kind === 'permanent') {
      return `A pasta continua no app: há anotações dela que não foram enviadas. ${friendlyMessage(res.error)}`;
    }
    return 'A pasta continua no app: há anotações dela para enviar. Conecte à internet e ao Google e tente de novo.';
  }

  const gone = new Set<string>();
  for (const r of await store.getRecents()) {
    const here = r.rootId === folderId || (await repo.guard.isInsideLocally(r.id, [folderId])) === true;
    if (here && !(await staysInside(r.id))) gone.add(r.id);
  }
  await repo.removeRoot(folderId);
  await store.removeRecents(gone);
  if (offline.getSnapshot().pinnedFolders.has(folderId)) await offline.unpinFolder(folderId);
  return null;
}

/** Anotações presas de uma pasta que saiu do app: o usuário a traz de volta e elas são enviadas. */
export async function addFolderBack({ repo, store, sync }: Pick<Services, 'repo' | 'store' | 'sync'>, pending: PendingSave): Promise<string> {
  try {
    const recent = (await store.getRecents()).find((r) => r.id === pending.fileId);
    const folder = recent?.rootId && recent.path?.[0] ? { id: recent.rootId, name: recent.path[0] } : await repo.folder(pending.parentId);
    await repo.addRoot(folder);
    await sync.syncNow();
    return `A pasta “${folder.name}” voltou para o app.`;
  } catch (err) {
    return errorKind(err) === 'permanent'
      ? 'A pasta deste PDF não existe mais no Drive. As anotações continuam guardadas neste aparelho.'
      : 'Para adicionar a pasta de novo, conecte à internet e ao Google.';
  }
}
