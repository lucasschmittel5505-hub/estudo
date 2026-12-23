/** Cadernos: a folha nova segue o mesmo caminho seguro das anotações. */
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { applyChanges, extractAnnotations } from '../annotations/pdfAnnotations';
import { LibraryRepository, SameNameError } from '../repo/libraryRepository';
import { LocalStore } from '../storage/localStore';
import { DocumentSession, type Viewer } from '../sync/documentSession';
import { SaveService } from '../sync/saveService';
import { FakeDrive } from '../test/fakeDrive';
import { directEngine, makeInk, makePdf, uniqueDbName } from '../test/fixtures';
import { createNotebook, singlePage } from './notebook';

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
let id: string;
const open: DocumentSession<{ pages: number }>[] = [];

async function session() {
  const s = new DocumentSession(id, { repo, store, saver, viewer, quietMs: 0, uploadIdleMs: 1e9 });
  open.push(s);
  await s.ready;
  return s;
}
const restart = () => {
  open.splice(0).forEach((s) => s.close());
  repo = new LibraryRepository(drive, store);
  saver = new SaveService(drive, store, repo.guard, directEngine);
};
const inDrive = () => drive.files.get(id)!.bytes;
const shown = (s: DocumentSession<{ pages: number }>) => s.getState().loaded!.sizes.length;

beforeEach(async () => {
  drive = new FakeDrive();
  store = await LocalStore.open(uniqueDbName());
  drive.addFolder('raiz', 'Medicina');
  drive.addFolder('fora', 'Pessoal');
  await store.setRoots([{ id: 'raiz', name: 'Medicina' }]);
  restart();
  id = (await repo.createPdf('Cardio', 'raiz', await createNotebook('#3b6d57', 'pautado'))).id;
  await saver.flush(id);
});
afterEach(() => {
  open.splice(0).forEach((s) => s.close());
  store.close();
});

it('nasce como PDF comum na pasta, com capa e uma folha, e já abre sem internet', async () => {
  expect(drive.files.get(id)!.meta.name).toBe('Cardio.pdf');
  expect(await pagesOf(inDrive())).toBe(2);
  expect((await store.getCachedFile(id))?.modifiedTime).toBe(drive.files.get(id)!.meta.modifiedTime);
});

it('a cor da capa fica anotada no Drive e volta na lista, também depois de renomear', async () => {
  const made = await repo.createPdf('Neuro', 'raiz', await createNotebook('#a94a48', 'branco'), '#a94a48');
  expect(made.book).toBe('#a94a48');
  await saver.flush(made.id);
  await repo.rename(made, 'Neurologia');
  expect(await repo.list('raiz')).toContainEqual(expect.objectContaining({ id: made.id, name: 'Neurologia.pdf', book: '#a94a48' }));
  // PDF comum não vira caderno.
  drive.addPdf('comum', 'Comum.pdf', 'raiz', await makePdf());
  expect((await repo.list('raiz')).find((e) => e.id === 'comum')).toMatchObject({ book: undefined });
});

it('a etiqueta escrita entra na capa', async () => {
  const dot = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
  const bytes = await createNotebook('#3b6d57', 'branco', dot);
  expect(await pagesOf(bytes)).toBe(2);
  expect(bytes.length).toBeGreaterThan((await createNotebook('#3b6d57', 'branco')).length);
});

it('não cria com nome repetido nem fora das pastas escolhidas', async () => {
  const bytes = await createNotebook('#3b6d57', 'branco');
  await expect(repo.createPdf('cardio', 'raiz', bytes)).rejects.toThrow(SameNameError);
  await expect(repo.createPdf('Outro', 'fora', bytes)).rejects.toThrow();
});

it('a folha nova aparece na hora, recebe escrita e sobe com ela', async () => {
  const s = await session();
  await s.addSheet('f1');
  expect(shown(s)).toBe(3);
  const mark = makeInk(2);
  s.getState().loaded!.ink.add(mark);
  await s.upload();
  expect(await pagesOf(inDrive())).toBe(3);
  expect((await extractAnnotations(inDrive())).map((e) => [e.annotation.id, e.annotation.page])).toEqual([[mark.id, 2]]);
  expect(await store.getPending(id)).toBeUndefined();
});

it('pedir a folha e fechar a aba em seguida não perde a folha nem o que falta enviar', async () => {
  const s = await session();
  const mark = makeInk(1);
  s.getState().loaded!.ink.add(mark);
  const adding = s.addSheet('f1');
  s.close();
  await adding;
  expect(await store.getPending(id)).toMatchObject({ sheets: ['f1'], pageCount: 3, upserts: [{ id: mark.id }] });
  restart();
  const again = await session();
  expect(shown(again)).toBe(3);
  expect(again.getState().loaded!.ink.all().map((a) => a.id)).toEqual([mark.id]);
  await again.upload();
  expect(await pagesOf(inDrive())).toBe(3);
  expect(await store.getPending(id)).toBeUndefined();
});

it('pedir a folha e trocar de aba: ela aparece na volta', async () => {
  const s = await session();
  const adding = s.addSheet('f1');
  s.park();
  await adding;
  s.resume();
  expect(shown(s)).toBe(3);
  await s.upload();
  expect(await pagesOf(inDrive())).toBe(3);
});

it('sem internet, a folha e o que foi escrito nela sobrevivem a fechar o app', async () => {
  const s = await session();
  await s.addSheet('f1');
  s.getState().loaded!.ink.add(makeInk(2));
  await s.saveLocal();
  restart();
  const again = await session();
  expect(shown(again)).toBe(3);
  expect(again.getState().loaded!.ink.forPage(2)).toHaveLength(1);
  await again.addSheet('f2');
  await again.upload();
  expect(await pagesOf(inDrive())).toBe(4);
});

it('um envio repetido não cria a folha duas vezes', async () => {
  const s = await session();
  await s.addSheet('f1');
  // O Drive gravou, mas a confirmação se perdeu.
  const target = (await store.getPending(id))!;
  drive.touchRemotely(id, (await applyChanges(inDrive(), [], [], ['f1'])).bytes);
  expect(target.sheets).toEqual(['f1']);
  await s.upload();
  expect(await pagesOf(inDrive())).toBe(3);
  expect([...drive.files.values()].some((f) => /conflito/.test(f.meta.name))).toBe(false);
});

it('folha pedida durante um envio vai no seguinte', async () => {
  const s = await session();
  s.getState().loaded!.ink.add(makeInk(1));
  drive.duringUpload = async () => {
    drive.duringUpload = null;
    await s.addSheet('f1');
  };
  await s.upload();
  await s.upload();
  expect(await pagesOf(inDrive())).toBe(3);
  expect(shown(s)).toBe(3);
  expect(await extractAnnotations(inDrive())).toHaveLength(1);
});

it('grifo de outro aparelho e folha daqui se juntam', async () => {
  const s = await session();
  await s.addSheet('f1');
  drive.touchRemotely(id, (await applyChanges(inDrive(), [makeInk(1)], [])).bytes);
  await s.upload();
  await s.refresh();
  expect(await pagesOf(inDrive())).toBe(3);
  expect(s.getState().loaded!.ink.forPage(1)).toHaveLength(1);
});

it('folhas nos dois aparelhos: as daqui vão para a cópia de conflito, nada se perde', async () => {
  const s = await session();
  await s.addSheet('f1');
  s.getState().loaded!.ink.add(makeInk(2));
  drive.touchRemotely(id, (await applyChanges(inDrive(), [makeInk(2)], [], ['outra'])).bytes);
  expect((await s.upload())?.kind).toBe('conflict');
  const copy = [...drive.files.values()].find((f) => /conflito/.test(f.meta.name))!;
  expect(await extractAnnotations(copy.bytes)).toHaveLength(1);
  expect(await extractAnnotations(inDrive())).toHaveLength(1);
  expect(await pagesOf(copy.bytes)).toBe(3);
});

it('PDF comum nunca ganha folhas', async () => {
  expect((await applyChanges(await makePdf(2), [], [], ['f1'])).pageCount).toBe(2);
});

it('a cópia para compartilhar leva o que ainda não subiu, e dá para levar uma página só', async () => {
  const s = await session();
  const mark = makeInk(1);
  s.getState().loaded!.ink.add(mark);
  const all = await s.copy();
  expect(await pagesOf(all)).toBe(2);
  const one = await singlePage(all, 1);
  expect(await pagesOf(one)).toBe(1);
  expect((await extractAnnotations(one)).map((e) => e.annotation.id)).toEqual([mark.id]);
  expect(one.byteLength).toBeLessThan(all.byteLength);
});
