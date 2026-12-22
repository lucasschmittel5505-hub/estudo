/** Corridas entre gravações, envios e aparelhos diferentes, direto no serviço de salvamento. */
import { afterEach, beforeEach, expect, it } from 'vitest';

import { applyChanges, extractAnnotations } from '../annotations/pdfAnnotations';
import { ScopeGuard } from '../repo/scopeGuard';
import { LocalStore } from '../storage/localStore';
import { FakeDrive } from '../test/fakeDrive';
import { directEngine, makeInk, makePdf, uniqueDbName } from '../test/fixtures';
import { SaveService, type SaveTarget } from './saveService';

let drive: FakeDrive;
let store: LocalStore;
let guard: ScopeGuard;
let service: SaveService;
let target: SaveTarget;

const inDrive = async () => (await extractAnnotations(drive.files.get('pdf1')!.bytes)).map((e) => e.annotation.id).sort();
const remoteAdds = async (...list: ReturnType<typeof makeInk>[]) =>
  drive.touchRemotely('pdf1', (await applyChanges(drive.files.get('pdf1')!.bytes, list, [])).bytes);

beforeEach(async () => {
  drive = new FakeDrive();
  store = await LocalStore.open(uniqueDbName());
  drive.addFolder('raiz', 'M');
  const meta = drive.addPdf('pdf1', 'C.pdf', 'raiz', await makePdf(2));
  guard = new ScopeGuard(drive, async () => ['raiz']);
  service = new SaveService(drive, store, guard, directEngine);
  target = { fileId: 'pdf1', name: 'C.pdf', parentId: 'raiz', baseModifiedTime: meta.modifiedTime, pageCount: 2 };
});
afterEach(() => store.close());

it('outro aparelho envia bem durante o nosso envio: nada se perde', async () => {
  const theirs = makeInk(1);
  const mine = makeInk(0);
  await service.saveDraft(target, [mine], [], 1);
  drive.duringUpload = async () => {
    drive.duringUpload = null;
    await remoteAdds(theirs);
  };
  expect(await service.flush('pdf1')).toMatchObject({ kind: 'saved', merged: true });
  expect(await inDrive()).toEqual([mine.id, theirs.id].sort());
});

it('outro aparelho envia enquanto o PDF é preparado: recomeça sobre a versão dele', async () => {
  const theirs = makeInk(1);
  const mine = makeInk(0);
  let first = true;
  service = new SaveService(drive, store, guard, {
    ...directEngine,
    apply: async (...args) => {
      const result = await applyChanges(...args);
      if (first) await remoteAdds(theirs);
      first = false;
      return result;
    },
  });
  await service.saveDraft(target, [mine], [], 1);
  expect(await service.flush('pdf1')).toMatchObject({ kind: 'saved', merged: true });
  expect(drive.calls.filter((c) => c.startsWith('update'))).toHaveLength(1);
  expect(await inDrive()).toEqual([mine.id, theirs.id].sort());
});

it('rascunho gravado enquanto a pasta é conferida não é sobrescrito', async () => {
  const a = makeInk(0);
  const late = makeInk(0);
  await service.saveDraft(target, [a], [], 1);
  const s: SaveService = new SaveService(drive, store, { assertInside: () => s.saveDraft(target, [a, late], [], 2) }, directEngine);
  await s.flush('pdf1');
  expect((await inDrive()).includes(late.id) || !!(await store.getPending('pdf1'))).toBe(true);
});

it('rascunho gravado bem na hora de concluir o envio continua guardado', async () => {
  const a = makeInk(0);
  const late = makeInk(0);
  await service.saveDraft(target, [a], [], 1);
  const finish = store.finishUpload.bind(store);
  let racing: Promise<void> | undefined;
  store.finishUpload = (...args) => {
    const done = finish(...args);
    racing = service.saveDraft(target, [a, late], [], 2);
    return done;
  };
  await service.flush('pdf1');
  await racing;
  expect((await store.getPending('pdf1'))?.upserts.map((u) => u.id)).toContain(late.id);
});

it('duas abas: o rascunho de uma não apaga o da outra', async () => {
  const [a, b, c] = [makeInk(0), makeInk(0), makeInk(0)];
  const tab2 = new SaveService(drive, store, guard, directEngine);
  await service.saveDraft(target, [a], [], 1);
  await tab2.saveDraft(target, [b], [], 2);
  await service.saveDraft(target, [a, c], [], 3);
  expect((await store.getPending('pdf1'))?.upserts.map((u) => u.id).sort()).toEqual([a.id, b.id, c.id].sort());
});

it('sem espaço para guardar o PDF, o envio continua valendo', async () => {
  await service.saveDraft(target, [makeInk(0)], [], 1);
  const db = (store as unknown as { db: { transaction: (s: string | string[], m?: string) => unknown } }).db;
  const real = db.transaction.bind(db);
  Object.defineProperty(store, 'db', {
    configurable: true,
    value: new Proxy(db, {
      get: (t, k) =>
        k === 'transaction'
          ? (names: string | string[], mode?: 'readwrite') => {
              if (mode === 'readwrite' && names.includes('files')) throw new DOMException('cheio', 'QuotaExceededError');
              return real(names, mode);
            }
          : typeof t[k as never] === 'function'
            ? (t[k as never] as (...a: unknown[]) => unknown).bind(t)
            : t[k as never],
    }),
  });
  expect((await service.flush('pdf1')).kind).toBe('saved');
  expect(await store.getPending('pdf1')).toBeUndefined();
});

it('anotação em página que não existe não é dada como enviada', async () => {
  const lost = makeInk(5);
  await service.saveDraft({ ...target, pageCount: undefined }, [lost], [], 1);
  const res = await service.flush('pdf1');
  expect(res).toMatchObject({ kind: 'error', error: { name: 'MissingPagesError' } });
  expect((await store.getPending('pdf1'))?.upserts).toEqual([lost]);
  expect(drive.calls.some((c) => c.startsWith('update') || c.startsWith('create'))).toBe(false);
});

it('um aviso de tela que falha não trava os próximos envios', async () => {
  const off = service.watch({
    done: () => {
      throw new Error('tela quebrada');
    },
  });
  await service.saveDraft(target, [makeInk(0)], [], 1);
  expect((await service.flush('pdf1')).kind).toBe('saved');
  off();
  expect((await service.flush('pdf1')).kind).toBe('nothing');
  expect(service.active).toBe(false);
});
