/** Abas que saem da frente e voltam, com a sessão de verdade: nada se perde, nada é relido. */
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Annotation } from '../annotations/model';
import { applyChanges, extractAnnotations } from '../annotations/pdfAnnotations';
import { LibraryRepository } from '../repo/libraryRepository';
import { LocalStore } from '../storage/localStore';
import { FakeDrive } from '../test/fakeDrive';
import { directEngine, makeInk, makePdf, uniqueDbName } from '../test/fixtures';
import { DocumentSession, type Viewer } from './documentSession';
import { SaveService } from './saveService';
import { SessionBank } from './sessionBank';

type Doc = { pages: number; destroyed: boolean };
let drive: FakeDrive;
let store: LocalStore;
let repo: LibraryRepository;
let saver: SaveService;
let bank: SessionBank<Doc>;
let all: DocumentSession<Doc>[];
let loads: number;

const viewer: Viewer<Doc> = {
  load: async (b) => (loads++, { pages: (await PDFDocument.load(b)).getPageCount(), destroyed: false }),
  pageCount: (d) => d.pages,
  pageSizes: async (d) => Array.from({ length: d.pages }, () => ({ width: 595, height: 842 })),
  completeSizes: async () => null,
  extract: (b) => extractAnnotations(b),
  apply: async (b, c, sheets) => (await applyChanges(b, c.upserts, c.deletes, sheets)).bytes,
  hide: () => undefined,
  destroy: (d) => (d.destroyed = true),
};

/** O que a tela faz ao mostrar um PDF e ao sair dele. */
function show(id: string) {
  const back = bank.take(id);
  back?.resume();
  const s = back ?? new DocumentSession<Doc>(id, { repo, store, saver, viewer, quietMs: 0, uploadIdleMs: 1e9 });
  if (!back) all.push(s);
  bank.show(s);
  return s;
}
const inkOf = (s: DocumentSession<Doc>) => s.getState().loaded!.ink;
const inDrive = async (id: string) => (await extractAnnotations(drive.files.get(id)!.bytes)).map((e) => e.annotation.id).sort();
const other = async (id: string, upserts: Annotation[]) => drive.touchRemotely(id, (await applyChanges(drive.files.get(id)!.bytes, upserts, [])).bytes);

beforeEach(async () => {
  drive = new FakeDrive();
  store = await LocalStore.open(uniqueDbName());
  repo = new LibraryRepository(drive, store);
  saver = new SaveService(drive, store, repo.guard, directEngine);
  bank = new SessionBank<Doc>(2, 1e9);
  all = [];
  loads = 0;
  drive.addFolder('raiz', 'Medicina');
  for (const id of ['a', 'b', 'c', 'd']) drive.addPdf(id, `${id}.pdf`, 'raiz', await makePdf(2));
  await store.setRoots([{ id: 'raiz', name: 'Medicina' }]);
});
afterEach(async () => {
  all.forEach((s) => s.close());
  await new Promise((r) => setTimeout(r, 20));
  store.close();
});

describe('voltar a uma aba', () => {
  it('é o mesmo PDF, com as anotações e o desfazer, sem abrir de novo', async () => {
    const a = show('a');
    await a.ready;
    const stroke = makeInk(0);
    inkOf(a).add(stroke);
    bank.park('a', a);
    await show('b').ready;
    expect(loads).toBe(2);
    const again = show('a');
    expect(again).toBe(a);
    expect(loads).toBe(2);
    expect(inkOf(again).get(stroke.id)).toBeTruthy();
    expect(inkOf(again).canUndo()).toBe(true);
  });

  it('o que foi escrito é gravado ao sair e enviado mesmo fora da tela', async () => {
    const a = show('a');
    await a.ready;
    const stroke = makeInk(0);
    inkOf(a).add(stroke);
    const sent = a.upload();
    bank.park('a', a);
    await sent;
    expect(await inDrive('a')).toEqual([stroke.id]);
    // Depois de voltar, apagar o traço que já subiu também vale.
    const again = show('a');
    inkOf(again).remove([stroke.id]);
    await again.upload();
    expect(await inDrive('a')).toEqual([]);
  });

  it('saiu antes de o PDF abrir: ele termina de abrir por trás', async () => {
    const a = show('a');
    bank.park('a', a);
    await a.ready;
    const again = show('a');
    expect(again).toBe(a);
    expect(again.getState().loaded).toBeTruthy();
    expect(loads).toBe(1);
  });

  it('saiu antes de um PDF enorme abrir: não abre à toa por trás', async () => {
    const a = new DocumentSession<Doc>('a', { repo, store, saver, viewer, quietMs: 0, uploadIdleMs: 1e9, heavyBytes: 10 });
    all.push(a);
    bank.show(a);
    bank.park('a', a);
    await a.ready;
    expect(loads).toBe(0);
    const again = show('a');
    expect(again).not.toBe(a);
    await again.ready;
    expect(again.getState().loaded).toBeTruthy();
  });

  it('outro aparelho mudou o PDF enquanto isso: a versão nova chega sem perder o daqui', async () => {
    const a = show('a');
    await a.ready;
    const mine = makeInk(0);
    inkOf(a).add(mine);
    bank.park('a', a);
    await a.saveLocal();
    const theirs = makeInk(1);
    await other('a', [theirs]);
    await a.refresh();
    expect(inkOf(a).get(theirs.id)).toBeUndefined();
    const again = show('a');
    await vi.waitFor(() => expect(inkOf(again).get(theirs.id)).toBeTruthy());
    expect(inkOf(again).get(mine.id)).toBeTruthy();
    await again.upload();
    expect(await inDrive('a')).toEqual([mine.id, theirs.id].sort());
  });

  it('a cópia do aparelho se renovou por trás: vale até sem internet', async () => {
    const a = show('a');
    await a.ready;
    bank.park('a', a);
    const theirs = makeInk(1);
    await other('a', [theirs]);
    await repo.open('a');
    drive.offline = true;
    const again = show('a');
    await vi.waitFor(() => expect(inkOf(again).get(theirs.id)).toBeTruthy());
  });
});

describe('espaço', () => {
  it('fecha a mais antiga quando passa do limite, sem perder o que foi escrito nela', async () => {
    const stroke = makeInk(0);
    for (const id of ['a', 'b', 'c']) {
      const s = show(id);
      await s.ready;
      if (id === 'a') inkOf(s).add(stroke);
      bank.park(id, s);
    }
    expect([bank.has('a'), bank.has('b'), bank.has('c')]).toEqual([false, true, true]);
    await vi.waitFor(async () => expect((await store.getPending('a'))?.upserts.map((u) => u.id)).toEqual([stroke.id]));
    const again = show('a');
    await again.ready;
    expect(inkOf(again).get(stroke.id)).toBeTruthy();
  });

  it('um PDF grande chegando tira os que não cabem com ele', async () => {
    bank = new SessionBank<Doc>(3, 1_000_000);
    const a = show('a');
    await a.ready;
    bank.park('a', a);
    bank.trim(10);
    expect(bank.has('a')).toBe(true);
    bank.trim(1_000_000);
    expect(bank.has('a')).toBe(false);
  });

  it('aba fechada não fica aberta por trás', async () => {
    const a = show('a');
    await a.ready;
    const { doc } = a.getState().loaded!;
    bank.forget('a');
    bank.park('a', a);
    expect(bank.has('a')).toBe(false);
    expect(doc.destroyed).toBe(true);
  });

  it('com erro ou só para ler, abre de novo em vez de voltar', async () => {
    drive.files.get('a')!.bytes = new Uint8Array([1, 2, 3]);
    const a = show('a');
    await a.ready;
    expect(a.getState().loadError ?? a.getState().readOnly).toBeTruthy();
    bank.park('a', a);
    expect(bank.has('a')).toBe(false);
  });
});
