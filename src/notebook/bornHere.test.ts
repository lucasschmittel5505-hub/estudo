/** O caderno nasce no aparelho e chega ao Drive depois: nada se perde nem se repete no caminho. */
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { applyChanges, extractAnnotations } from '../annotations/pdfAnnotations';
import { LibraryRepository, SameNameError } from '../repo/libraryRepository';
import { LocalStore } from '../storage/localStore';
import { DocumentSession, type Viewer } from '../sync/documentSession';
import { SaveService } from '../sync/saveService';
import { FakeDrive } from '../test/fakeDrive';
import { directEngine, makeInk, uniqueDbName } from '../test/fixtures';
import { createNotebook } from './notebook';

const pagesOf = async (b: Uint8Array) => (await PDFDocument.load(b)).getPageCount();
const viewer: Viewer<{ pages: number }> = {
  load: async (b) => ({ pages: await pagesOf(b) }),
  pageCount: (d) => d.pages,
  pageSizes: async (d) => Array.from({ length: d.pages }, () => ({ width: 595.28, height: 841.89 })),
  completeSizes: async () => null,
  extract: extractAnnotations,
  apply: async (b, c, sheets) => (await applyChanges(b, c.upserts, c.deletes, sheets)).bytes,
  hide: () => undefined,
  destroy: () => undefined,
};

let drive: FakeDrive;
let store: LocalStore;
let repo: LibraryRepository;
let saver: SaveService;
let bytes: Uint8Array;
const open: DocumentSession<{ pages: number }>[] = [];

async function session(id: string, uploadIdleMs = 1e9) {
  const s = new DocumentSession(id, { repo, store, saver, viewer, quietMs: 0, uploadIdleMs });
  open.push(s);
  await s.ready;
  return s;
}
const restart = () => {
  open.splice(0).forEach((s) => s.close());
  repo = new LibraryRepository(drive, store);
  saver = new SaveService(drive, store, repo.guard, directEngine);
};
const make = (name = 'Cardio') => repo.createPdf(name, 'raiz', bytes, '#a94a48');
const idsIn = async (id: string) => (await extractAnnotations(drive.files.get(id)!.bytes)).map((e) => e.annotation.id).sort();
const pdfs = () => [...drive.files.values()].filter((f) => f.bytes.length);

beforeEach(async () => {
  drive = new FakeDrive();
  store = await LocalStore.open(uniqueDbName());
  drive.addFolder('raiz', 'Medicina');
  await store.setRoots([{ id: 'raiz', name: 'Medicina' }]);
  restart();
  bytes = await createNotebook('#a94a48', 'pautado');
  await repo.list('raiz');
  await repo.reserve();
  drive.calls = [];
});
afterEach(async () => {
  open.splice(0).forEach((s) => s.close());
  await new Promise((r) => setTimeout(r, 20));
  store.close();
});

it('cria e abre sem esperar o Drive, e aparece na pasta', async () => {
  const made = await make();
  const s = await session(made.id);
  expect(drive.calls).toEqual([]);
  expect(s.getState().loaded!.sizes).toHaveLength(2);
  expect(await repo.listCached('raiz')).toContainEqual(made);
});

it('o Drive recebe um arquivo só, já com o que foi escrito, com o mesmo id, nome e cor', async () => {
  const made = await make();
  const s = await session(made.id);
  const mark = makeInk(1);
  s.getState().loaded!.ink.add(mark);
  await s.addSheet('f1');
  await s.upload();
  expect(pdfs()).toHaveLength(1);
  const { meta } = drive.files.get(made.id)!;
  expect(meta).toMatchObject({ name: 'Cardio.pdf', parents: ['raiz'], appProperties: { acantoCapa: '#a94a48' } });
  expect(await pagesOf(drive.files.get(made.id)!.bytes)).toBe(3);
  expect(await idsIn(made.id)).toEqual([mark.id]);
  expect(await store.getPending(made.id)).toBeUndefined();
  expect((await store.getFileMeta(made.id))?.modifiedTime).toBe(meta.modifiedTime);
});

it('sobe sozinho mesmo sem nada escrito', async () => {
  const made = await make();
  await session(made.id, 1);
  await vi.waitFor(() => expect(drive.files.has(made.id)).toBe(true));
  await vi.waitFor(async () => expect(await store.getPending(made.id)).toBeUndefined());
});

it('o que é escrito durante a criação vai logo depois', async () => {
  const made = await make();
  const s = await session(made.id);
  const [a, b] = [makeInk(1), makeInk(1)];
  s.getState().loaded!.ink.add(a);
  drive.duringUpload = async () => {
    drive.duringUpload = null;
    s.getState().loaded!.ink.add(b);
    await s.saveLocal();
  };
  await s.upload();
  expect(await idsIn(made.id)).toEqual([a.id, b.id].sort());
  expect(pdfs()).toHaveLength(1);
  expect(await store.getPending(made.id)).toBeUndefined();
});

it('a confirmação se perde: a nova tentativa não cria outro nem perde o que veio depois', async () => {
  const made = await make();
  const s = await session(made.id);
  const [a, b] = [makeInk(1), makeInk(1)];
  s.getState().loaded!.ink.add(a);
  drive.loseNextResponse = true;
  expect((await s.upload())?.kind).toBe('error');
  s.getState().loaded!.ink.add(b);
  s.getState().loaded!.ink.remove([a.id]);
  await s.saveLocal();
  restart();
  expect((await saver.flush(made.id)).kind).toBe('saved');
  expect(pdfs()).toHaveLength(1);
  expect(await idsIn(made.id)).toEqual([b.id]);
  expect(await store.getPending(made.id)).toBeUndefined();
});

describe('sem internet', () => {
  it('nasce, recebe escrita, sobrevive a fechar o app e sobe quando a internet volta', async () => {
    drive.offline = true;
    const made = await make();
    const mark = makeInk(1);
    (await session(made.id)).getState().loaded!.ink.add(mark);
    await open[0].saveLocal();
    restart();
    const again = await session(made.id);
    expect(again.getState().loaded!.ink.get(mark.id)).toBeTruthy();
    expect((await again.upload())?.kind).toBe('error');
    drive.offline = false;
    await again.upload();
    expect(await idsIn(made.id)).toEqual([mark.id]);
  });

  it('com a reserva vazia, diz que não dá em vez de criar pela metade', async () => {
    await repo.dropReserve();
    drive.offline = true;
    await expect(make()).rejects.toThrow();
    expect(await store.pendingIds()).toEqual([]);
  });
});

it('enquanto não sobe, a pasta relida do Drive continua mostrando o caderno', async () => {
  const made = await make();
  expect((await repo.list('raiz')).filter((e) => e.id === made.id)).toHaveLength(1);
  await saver.flush(made.id);
  expect((await repo.list('raiz')).filter((e) => e.id === made.id)).toHaveLength(1);
});

it('perguntar por versão nova antes de ele existir no Drive não dá erro', async () => {
  const made = await make();
  const s = await session(made.id);
  await s.refresh();
  expect(s.getState().status.kind).toBe('idle');
  expect(drive.calls).toEqual([]);
});

it('mudar o nome antes de subir: nasce no Drive com o nome novo', async () => {
  const made = await make();
  await repo.rename(made, 'Neuro');
  expect(drive.calls).toEqual([]);
  await saver.flush(made.id);
  expect(drive.files.get(made.id)!.meta.name).toBe('Neuro.pdf');
  expect((await store.getFileMeta(made.id))?.name).toBe('Neuro.pdf');
});

it('mudar o nome bem durante a criação também vale', async () => {
  const made = await make();
  drive.duringUpload = async () => {
    drive.duringUpload = null;
    await repo.rename(made, 'Neuro');
  };
  await saver.flush(made.id);
  expect(drive.files.get(made.id)!.meta.name).toBe('Neuro.pdf');
});

it('a confirmação se perde e o nome muda antes da nova tentativa: vale o nome novo', async () => {
  const made = await make();
  const s = await session(made.id);
  const mark = makeInk(1);
  s.getState().loaded!.ink.add(mark);
  drive.loseNextResponse = true;
  expect((await s.upload())?.kind).toBe('error');
  await repo.rename(made, 'Neuro');
  // A troca do nome também falha uma vez.
  const label = drive.updateLabel.bind(drive);
  drive.updateLabel = () => Promise.reject(new TypeError('Failed to fetch'));
  expect((await saver.flush(made.id)).kind).toBe('error');
  drive.updateLabel = label;
  await saver.flush(made.id);
  expect(drive.files.get(made.id)!.meta.name).toBe('Neuro.pdf');
  expect(pdfs()).toHaveLength(1);
  expect(await idsIn(made.id)).toEqual([mark.id]);
  expect((await store.getFileMeta(made.id))?.name).toBe('Neuro.pdf');
  expect(await store.getPending(made.id)).toBeUndefined();
});

it('sem mudar o nome aqui, a nova tentativa não desfaz um nome dado em outro aparelho', async () => {
  const made = await make();
  drive.loseNextResponse = true;
  await saver.flush(made.id);
  await drive.updateLabel(made.id, { name: 'De outro lugar.pdf' });
  await saver.flush(made.id);
  expect(drive.files.get(made.id)!.meta.name).toBe('De outro lugar.pdf');
});

it('o nome muda durante a criação e a troca falha: continua pendente até valer', async () => {
  const made = await make();
  drive.duringUpload = async () => {
    drive.duringUpload = null;
    await repo.rename(made, 'Neuro');
  };
  const label = drive.updateLabel.bind(drive);
  drive.updateLabel = () => Promise.reject(new TypeError('Failed to fetch'));
  expect((await saver.flush(made.id)).kind).toBe('error');
  expect(await store.getPending(made.id)).toBeDefined();
  drive.updateLabel = label;
  await saver.flush(made.id);
  expect(drive.files.get(made.id)!.meta.name).toBe('Neuro.pdf');
  expect((await store.getFileMeta(made.id))?.name).toBe('Neuro.pdf');
  expect(await store.getPending(made.id)).toBeUndefined();
});

describe('a lista do Drive já estava a caminho', () => {
  /** Uma lista pedida agora, que só responde (com o que havia agora) depois de answer(). */
  const lateList = () => {
    const ask = drive.listChildren.bind(drive);
    let answer = () => undefined as void;
    const gate = new Promise<void>((r) => (answer = r));
    drive.listChildren = async (...args) => {
      drive.listChildren = ask;
      const files = await ask(...args);
      await gate;
      return files;
    };
    return { listed: repo.list('raiz'), answer: () => answer() };
  };
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it('o caderno criado no meio não some', async () => {
    const { listed, answer } = lateList();
    await settle();
    const made = await make();
    answer();
    expect(await listed).toContainEqual(made);
    expect((await repo.listCached('raiz'))!.filter((e) => e.id === made.id)).toEqual([made]);
  });

  it('nem se ele também já subiu', async () => {
    const { listed, answer } = lateList();
    await settle();
    const made = await make();
    await saver.flush(made.id);
    answer();
    expect((await listed).filter((e) => e.id === made.id)).toHaveLength(1);
  });

  it('o nome trocado no meio não volta ao antigo', async () => {
    const made = await make();
    await saver.flush(made.id);
    await repo.list('raiz');
    const { listed, answer } = lateList();
    await settle();
    await repo.rename(made, 'Neuro', () => undefined);
    answer();
    expect((await listed).find((e) => e.id === made.id)?.name).toBe('Neuro.pdf');
    expect((await repo.listCached('raiz'))!.find((e) => e.id === made.id)?.name).toBe('Neuro.pdf');
    // A próxima já traz o que está no Drive, inclusive um nome dado em outro lugar.
    await drive.updateLabel(made.id, { name: 'Outro.pdf' });
    expect((await repo.list('raiz')).find((e) => e.id === made.id)?.name).toBe('Outro.pdf');
  });
});

it('dois seguidos usam ids diferentes, e nome repetido é recusado na hora', async () => {
  const [a, b] = [await make('Um'), await make('Dois')];
  expect(a.id).not.toBe(b.id);
  await expect(make('um')).rejects.toBeInstanceOf(SameNameError);
  await saver.flushAll();
  expect(pdfs().map((f) => f.meta.name).sort()).toEqual(['Dois.pdf', 'Um.pdf']);
});

it('fora das pastas escolhidas não nasce, e se a pasta saiu do app não sobe', async () => {
  drive.addFolder('fora', 'Pessoal');
  await expect(repo.createPdf('X', 'fora', bytes)).rejects.toThrow();
  const made = await make();
  await store.setRoots([]);
  restart();
  expect((await saver.flush(made.id)).kind).toBe('error');
  expect(drive.files.has(made.id)).toBe(false);
  expect((await store.getPending(made.id))?.create).toBeTruthy();
});
