import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { extractAnnotations } from '../annotations/pdfAnnotations';
import { LibraryRepository } from '../repo/libraryRepository';
import { LocalStore } from '../storage/localStore';
import { FakeDrive } from '../test/fakeDrive';
import { directEngine, makeInk, makePdf, uniqueDbName } from '../test/fixtures';
import { addFolderBack, removeFolder } from './folders';
import { OfflineManager } from './offlineManager';
import { SaveService } from './saveService';
import { backoffDelay, SyncManager } from './syncManager';

let drive: FakeDrive;
let store: LocalStore;
let repo: LibraryRepository;
let saver: SaveService;
let offline: OfflineManager;
let sync: SyncManager;
let connected: boolean;

const inDrive = async (id: string) => (await extractAnnotations(drive.files.get(id)!.bytes)).map((e) => e.annotation.id);
const draft = async (id: string) => {
  const a = makeInk(0);
  const { name, modifiedTime } = drive.files.get(id)!.meta;
  await saver.saveDraft({ fileId: id, name, parentId: 'raiz', baseModifiedTime: modifiedTime, pageCount: 1 }, [a], [], 1);
  return a;
};
const wire = async (limit?: number) => {
  repo = new LibraryRepository(drive, store);
  saver = new SaveService(drive, store, repo.guard, directEngine);
  offline = await OfflineManager.create(store, repo, limit);
  sync = new SyncManager({ store, saver, offline, isConnected: () => connected, isOnline: () => true, login: async () => null });
};
const cached = async () => (await store.listFileMeta()).map((m) => m.fileId).sort();

beforeEach(async () => {
  drive = new FakeDrive();
  store = await LocalStore.open(uniqueDbName());
  connected = true;
  drive.addFolder('raiz', 'Medicina');
  drive.addFolder('sub', 'Cardiologia', 'raiz');
  for (const [id, parent] of [['a', 'raiz'], ['b', 'raiz'], ['c', 'sub']]) drive.addPdf(id, `${id}.pdf`, parent, await makePdf(1));
  await store.setRoots([{ id: 'raiz', name: 'Medicina' }]);
  await wire();
});
afterEach(async () => {
  await new Promise((r) => setTimeout(r, 20));
  store.close();
});

describe('sincronizador', () => {
  it('sem internet guarda tudo; na volta envia tudo', async () => {
    const [a, c] = [await draft('a'), await draft('c')];
    drive.offline = true;
    await sync.syncNow();
    expect(sync.getState()).toMatchObject({ pendingCount: 2, busy: false, problem: null });
    drive.offline = false;
    await sync.syncNow();
    await vi.waitFor(() => expect(sync.getState().pendingCount).toBe(0));
    expect([await inDrive('a'), await inDrive('c')]).toEqual([[a.id], [c.id]]);
    expect(sync.getState().lastSyncAt).not.toBeNull();
  });

  it('sem internet, para na primeira falha em vez de insistir em cada PDF', async () => {
    await draft('a');
    await draft('b');
    drive.offline = true;
    drive.calls = [];
    await sync.syncNow();
    expect(drive.calls).toHaveLength(1);
  });

  it('tenta de novo sozinho depois de uma falha', async () => {
    const a = await draft('a');
    drive.failWith.set('a', { status: 500 });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const run = sync.syncNow();
      await vi.waitFor(async () => {
        await vi.advanceTimersByTimeAsync(1);
        expect((await store.getPending('a'))?.status).toBe('error');
      });
      await run;
      drive.failWith.clear();
      await vi.advanceTimersByTimeAsync(10_000);
    } finally {
      vi.useRealTimers();
    }
    await vi.waitFor(async () => expect(await inDrive('a')).toEqual([a.id]));
  });

  it.each([
    ['arquivo apagado (404)', 404, /não existe mais/],
    ['sem permissão (403)', 403, /não deixa alterar/],
  ])('%s: avisa, não fica em laço e não atrapalha os outros', async (_n, status, message) => {
    await draft('a');
    const b = await draft('b');
    drive.failWith.set('a', { status });
    await sync.syncNow();
    expect(sync.getState().problem).toMatch(message);
    expect(await inDrive('b')).toEqual([b.id]);
    drive.calls = [];
    await (sync as unknown as { run(force: boolean): Promise<void> }).run(false);
    expect(drive.calls.filter((c) => c === 'get:a')).toEqual([]);
    expect(await store.getPending('a')).toBeDefined();
    // Quando o usuário resolve e pede, vai.
    drive.failWith.clear();
    await sync.syncNow();
    expect(sync.getState().problem).toBeNull();
  });

  it('PDF na lixeira do Drive: explica e guarda as anotações', async () => {
    await draft('a');
    drive.files.get('a')!.meta.trashed = true;
    await sync.syncNow();
    expect(sync.getState().problem).toMatch(/lixeira/);
    expect(await store.getPending('a')).toBeDefined();
  });

  it('sem acesso ao Google não chama o Drive e não vira problema', async () => {
    await draft('a');
    connected = false;
    drive.calls = [];
    await sync.syncNow();
    expect(sync.getState()).toMatchObject({ connected: false, problem: null });
    expect(drive.calls).toEqual([]);
  });

  it('conectou sem sair da página: envia na hora o que esperava', async () => {
    const a = await draft('a');
    connected = false;
    await sync.syncNow();
    expect(sync.getState().connected).toBe(false);
    connected = true;
    await sync.connect();
    await vi.waitFor(() => expect(sync.getState()).toMatchObject({ connected: true, pendingCount: 0, busy: false }));
    expect(await inDrive('a')).toEqual([a.id]);
  });

  it('a espera cresce a cada falha, com variação e teto', () => {
    expect(backoffDelay(1, 0.5)).toBe(5000);
    expect(backoffDelay(3, 0.5)).toBe(20_000);
    expect(backoffDelay(50, 1)).toBeLessThanOrEqual(450_000);
    expect(backoffDelay(2, 0)).not.toBe(backoffDelay(2, 1));
  });
});

describe('guardar para uso sem internet', () => {
  it('a pasta marcada traz as subpastas, um PDF por vez, e depois as novidades', async () => {
    let now = 0;
    let most = 0;
    const download = drive.download.bind(drive);
    drive.download = async (id) => {
      most = Math.max(most, ++now);
      const bytes = await download(id);
      now--;
      return bytes;
    };
    await offline.pinFolder({ id: 'raiz', name: 'Medicina' });
    await sync.syncNow();
    expect(await cached()).toEqual(['a', 'b', 'c']);
    expect(most).toBe(1);
    drive.addPdf('d', 'd.pdf', 'sub', await makePdf(1));
    drive.touchRemotely('a');
    drive.calls = [];
    await sync.syncNow();
    expect(drive.calls.filter((c) => c.startsWith('download')).sort()).toEqual(['download:a', 'download:d']);
    await vi.waitFor(() => expect(offline.getSnapshot().files).toMatchObject({ a: 'ready', d: 'ready' }));
    // Tudo abre sem internet.
    drive.offline = true;
    expect(await repo.openLocal('c')).not.toBeNull();
  });

  it('o PDF marcado sem internet fica na fila e desce quando ela volta, mesmo reabrindo o app', async () => {
    drive.offline = true;
    await offline.pinFile({ id: 'c', name: 'c.pdf' });
    await sync.syncNow();
    expect(offline.getSnapshot().files.c).toBe('queued');
    await wire();
    expect(offline.getSnapshot().pinnedFiles.has('c')).toBe(true);
    drive.offline = false;
    await sync.syncNow();
    expect(await cached()).toEqual(['c']);
  });

  it('no limite de espaço saem os menos usados, nunca os marcados nem os com envio pendente', async () => {
    const size = drive.files.get('a')!.bytes.length;
    drive.addPdf('e', 'e.pdf', 'raiz', await makePdf(1));
    drive.addPdf('f', 'f.pdf', 'raiz', await makePdf(1));
    // Os marcados não contam no limite dos outros.
    await wire(size * 2.5);
    await offline.pinFile({ id: 'a', name: 'a.pdf' });
    await draft('b');
    for (const id of ['a', 'b', 'c', 'e', 'f']) {
      await repo.open(id);
      await store.patchFileMeta(id, { lastOpened: 'abcef'.indexOf(id) + 1 });
      await new Promise((r) => setTimeout(r, 30));
    }
    await vi.waitFor(async () => expect(await cached()).toEqual(['a', 'b', 'f']));
  });

  it('marcados que não cabem geram um aviso claro', async () => {
    vi.stubGlobal('navigator', { storage: { estimate: async () => ({ quota: 100 }) } });
    await offline.pinFile({ id: 'a', name: 'a.pdf' });
    await sync.syncNow();
    vi.unstubAllGlobals();
    expect(sync.getState().problem).toMatch(/espaço/);
  });

  it('os avisos de download vêm juntos, e o último nunca se perde', async () => {
    let told = 0;
    await offline.pinFolder({ id: 'raiz', name: 'Medicina' });
    offline.subscribe(() => told++);
    await sync.syncNow();
    await vi.waitFor(() => expect(offline.getSnapshot().folders.raiz).toMatchObject({ ready: 3, total: 3 }));
    expect(told).toBeLessThan(8);
  });

  it('a pasta marcada diz quanto falta, e só conta como guardada com tudo no aparelho', async () => {
    const seen: string[] = [];
    offline.publishEvery = 0;
    offline.subscribe(() => {
      const p = offline.getSnapshot().folders.raiz;
      if (p?.known && seen.at(-1) !== `${p.ready}/${p.total}`) seen.push(`${p.ready}/${p.total}`);
    });
    await offline.pinFolder({ id: 'raiz', name: 'Medicina' });
    expect(offline.getSnapshot().folders.raiz).toMatchObject({ known: false });
    await sync.syncNow();
    await vi.waitFor(() => expect(seen).toEqual(['0/3', '1/3', '2/3', '3/3']));
    expect(offline.getSnapshot().folders.sub).toMatchObject({ ready: 1, total: 1 });
    // Reabrindo sem internet, continua sabendo.
    drive.offline = true;
    await wire();
    expect(offline.getSnapshot().folders.raiz).toMatchObject({ ready: 3, total: 3, known: true });
  });

  it('PDF pesado da pasta espera o que está aberto fechar', async () => {
    drive.files.get('b')!.meta.size = String(200 * 1024 ** 2);
    const detach = sync.attach({ fileId: () => 'a', ready: Promise.resolve(), isQuiet: () => true, saveLocal: vi.fn(), sync: vi.fn(), refresh: vi.fn(async () => undefined) });
    await offline.pinFolder({ id: 'raiz', name: 'Medicina' });
    await sync.syncNow();
    expect(await cached()).toEqual(['c']);
    detach();
    await sync.syncNow();
    expect(await cached()).toEqual(['a', 'b', 'c']);
  });

  it('liberar espaço tira só o que não está marcado nem pendente', async () => {
    await repo.open('a');
    await repo.open('b');
    await repo.open('c');
    await offline.pinFolder({ id: 'sub', name: 'Cardiologia' });
    await draft('b');
    await offline.clearUnpinned();
    expect(await cached()).toEqual(['b', 'c']);
    expect(drive.files.has('a')).toBe(true);
  });
});

it('download em segundo plano que termina depois de um envio não regride a cópia do aparelho', async () => {
  await repo.open('a');
  await offline.pinFile({ id: 'a', name: 'a.pdf' });
  drive.touchRemotely('a');
  const download = drive.download.bind(drive);
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let waiting = false;
  drive.download = async (id) => {
    const bytes = await download(id);
    if (!waiting) {
      waiting = true;
      await gate;
    }
    return bytes;
  };
  const job = offline.refresh(true);
  await vi.waitFor(() => expect(waiting).toBe(true));
  const mine = await draft('a');
  await saver.flush('a');
  release();
  await job;
  const copy = (await store.getCachedFile('a'))!;
  expect(copy.modifiedTime).toBe(drive.files.get('a')!.meta.modifiedTime);
  expect((await extractAnnotations(copy.bytes)).map((e) => e.annotation.id)).toEqual([mine.id]);
});

describe('PDF aberto e parado', () => {
  const session = () => ({ fileId: () => 'a', ready: Promise.resolve(), isQuiet: () => true, saveLocal: vi.fn(), sync: vi.fn(), refresh: vi.fn(async () => undefined) });

  it('pergunta ao Drive se mudou; sem acesso ao Google ou com o app escondido, não', async () => {
    const s = session();
    const detach = sync.attach(s);
    await sync.checkOpenPdf();
    expect(s.refresh).toHaveBeenCalledTimes(1);
    connected = false;
    await sync.checkOpenPdf();
    connected = true;
    vi.stubGlobal('document', { visibilityState: 'hidden' });
    await sync.checkOpenPdf();
    vi.unstubAllGlobals();
    detach();
    await sync.checkOpenPdf();
    expect(s.refresh).toHaveBeenCalledTimes(1);
  });
});

describe('tirar uma pasta do app', () => {
  const parts = () => ({ repo, store, saver, offline, sync });
  const recent = (id: string) => store.touchRecent({ id, name: id, parentId: 'raiz', modifiedTime: '', rootId: 'raiz', path: ['Medicina'] });

  it('envia antes o que falta e limpa os Recentes dela', async () => {
    await repo.list('raiz');
    const a = await draft('a');
    await recent('a');
    await store.touchRecent({ id: 'x', name: 'x', parentId: 'outra', modifiedTime: '', rootId: 'outra' });
    expect(await removeFolder(parts(), 'raiz')).toBeNull();
    expect(await inDrive('a')).toEqual([a.id]);
    expect(await store.getRoots()).toEqual([]);
    expect((await store.getRecents()).map((r) => r.id)).toEqual(['x']);
  });

  it('sem internet, a pasta fica e a explicação aparece', async () => {
    await repo.list('raiz');
    await draft('a');
    await recent('a');
    drive.offline = true;
    expect(await removeFolder(parts(), 'raiz')).toMatch(/continua no app.*internet/);
    expect(await store.getRoots()).toHaveLength(1);
    expect(await store.getRecents()).toHaveLength(1);
    expect(await store.getPending('a')).toBeDefined();
  });

  it.each([true, false])('pendência já presa: adicionar a pasta de novo resolve (nos Recentes: %s)', async (known) => {
    const a = await draft('a');
    if (known) await recent('a');
    await store.setRoots([]); // como a versão anterior do app deixava
    await sync.syncNow();
    expect(await inDrive('a')).toEqual([]);
    const stuck = (await store.getPending('a'))!;
    expect(stuck.lastError).toMatch(/fora das pastas/);
    expect(await addFolderBack(parts(), stuck)).toMatch(/Medicina/);
    expect(await store.getRoots()).toEqual([{ id: 'raiz', name: 'Medicina' }]);
    expect(await inDrive('a')).toEqual([a.id]);
    expect(await store.listPending()).toEqual([]);
  });
});
