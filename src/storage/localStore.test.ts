import { openDB } from 'idb';
import { expect, it } from 'vitest';

import { makeInk, uniqueDbName } from '../test/fixtures';
import { LocalStore, type PendingSave } from './localStore';

/** Cria um banco como o da versão anterior do app, com dados de verdade. */
async function oldDatabase(name: string) {
  const db = await openDB(name, 1, {
    upgrade(d) {
      d.createObjectStore('kv');
      d.createObjectStore('view');
      d.createObjectStore('files', { keyPath: 'fileId' });
      d.createObjectStore('pending', { keyPath: 'fileId' });
    },
  });
  const ink = makeInk(0);
  await db.put('kv', [{ id: 'raiz', name: 'Medicina' }], 'roots');
  await db.put('kv', [{ id: 'pdf1', name: 'Cardio.pdf', parentId: 'raiz', modifiedTime: 'v1', rootId: 'raiz' }], 'recents');
  await db.put('view', { page: 7, zoom: 1.5, offsetInPage: 0, updatedAt: 1 }, 'pdf1');
  await db.put('files', { fileId: 'pdf1', modifiedTime: 'v1', bytes: new Uint8Array([1, 2, 3]), lastOpened: 5 });
  await db.put('files', { fileId: 'pdf2', modifiedTime: 'v9', bytes: new Uint8Array([4]), lastOpened: 6 });
  await db.put('pending', { fileId: 'pdf1', name: 'Cardio.pdf', parentId: 'raiz', baseModifiedTime: 'v1', upserts: [ink], deletes: [], revision: 3, status: 'error', updatedAt: 1 });
  db.close();
  return ink;
}

it('atualizar o app preserva rascunhos, recentes, pastas, posição e PDFs guardados', async () => {
  const name = uniqueDbName();
  const ink = await oldDatabase(name);
  const store = await LocalStore.open(name);
  expect(await store.getRoots()).toHaveLength(1);
  expect(await store.getRecents()).toHaveLength(1);
  expect((await store.getView('pdf1'))?.page).toBe(7);
  expect((await store.getPending('pdf1'))?.upserts).toEqual([ink]);
  expect(await store.getCachedFile('pdf1')).toMatchObject({ modifiedTime: 'v1', bytes: new Uint8Array([1, 2, 3]), size: 3, lastOpened: 5 });
  expect((await store.listFileMeta()).map((m) => m.fileId)).toEqual(['pdf1', 'pdf2']);
  store.close();
});

it('gravações ao mesmo tempo no mesmo rascunho não se atropelam', async () => {
  const store = await LocalStore.open(uniqueDbName());
  const base: PendingSave = { fileId: 'x', name: '', parentId: '', baseModifiedTime: '', upserts: [], deletes: [], revision: 0, status: 'draft', updatedAt: 0 };
  await Promise.all(Array.from({ length: 20 }, () => store.updatePending('x', (p) => ({ ...(p ?? base), revision: (p?.revision ?? 0) + 1 }))));
  expect((await store.getPending('x'))?.revision).toBe(20);
  store.close();
});

it('se o Safari derrubar a conexão com o banco, reabre e grava', async () => {
  const store = await LocalStore.open(uniqueDbName());
  store.close();
  await store.setView('x', { page: 1, zoom: 1, offsetInPage: 0, updatedAt: 1 });
  expect((await store.getView('x'))?.page).toBe(1);
  store.close();
});

it('os tamanhos das páginas só valem para a versão em que foram medidos', async () => {
  const store = await LocalStore.open(uniqueDbName());
  const pageSizes = [{ width: 1, height: 2 }];
  await store.putCachedFile({ fileId: 'x', modifiedTime: 'v1', bytes: new Uint8Array(1), pageSizes });
  await store.putCachedFile({ fileId: 'x', modifiedTime: 'v2', bytes: new Uint8Array(1) }, true); // envio nosso
  expect((await store.getFileMeta('x'))?.pageSizes).toEqual(pageSizes);
  await store.putCachedFile({ fileId: 'x', modifiedTime: 'v3', bytes: new Uint8Array(1) }); // veio de fora
  expect((await store.getFileMeta('x'))?.pageSizes).toBeUndefined();
  store.close();
});

it('a posição de leitura já conhecida não espera o banco, mesmo ocupado com um PDF grande', async () => {
  const store = await LocalStore.open(uniqueDbName());
  await store.setView('x', { page: 4, zoom: 1, offsetInPage: 0, updatedAt: 1 });
  (store as unknown as { db: { get: () => Promise<never> } }).db.get = () => new Promise(() => undefined);
  expect((await store.getView('x'))?.page).toBe(4);
  store.close();
});
