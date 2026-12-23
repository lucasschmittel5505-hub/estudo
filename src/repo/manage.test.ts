import { afterEach, beforeEach, expect, it } from 'vitest';

import { HttpDriveClient } from '../drive/driveClient';
import { LocalStore } from '../storage/localStore';
import { FakeDrive } from '../test/fakeDrive';
import { makePdf, uniqueDbName } from '../test/fixtures';
import { LibraryRepository, SameNameError } from './libraryRepository';
import { OutOfScopeError } from './scopeGuard';

let drive: FakeDrive;
let store: LocalStore;
let repo: LibraryRepository;

beforeEach(async () => {
  drive = new FakeDrive();
  store = await LocalStore.open(uniqueDbName());
  drive.addFolder('raiz', 'Medicina');
  drive.addFolder('cardio', 'Cardiologia', 'raiz');
  drive.addFolder('pessoal', 'Pessoal');
  drive.addPdf('aula', 'Aula 1.pdf', 'cardio', await makePdf(1));
  drive.addPdf('rg', 'RG.pdf', 'pessoal', await makePdf(1));
  repo = new LibraryRepository(drive, store);
  await repo.addRoot({ id: 'raiz', name: 'Medicina' });
});

afterEach(() => store.close());

it('o acesso ao Drive não tem como apagar nem mover', () => {
  const names = [...Object.getOwnPropertyNames(HttpDriveClient.prototype), ...Object.getOwnPropertyNames(FakeDrive.prototype)];
  expect(names.filter((n) => /delete|trash|remove|move|apag/i.test(n))).toEqual([]);
});

it('cria pasta dentro das escolhidas e a mostra na hora, também sem internet', async () => {
  const made = await repo.createFolder('Provas', 'cardio');
  expect(drive.files.get(made.id)!.meta.parents).toEqual(['cardio']);
  expect((await repo.listCached('cardio'))!.map((e) => e.name)).toContain('Provas');
  expect((await repo.createFolder('Direto na raiz', 'raiz')).name).toBe('Direto na raiz');
});

it('não aceita duas pastas com o mesmo nome no mesmo lugar', async () => {
  await expect(repo.createFolder(' cardiologia', 'raiz')).rejects.toBeInstanceOf(SameNameError);
  await repo.createFolder('Pneumologia', 'raiz');
  await expect(repo.rename({ kind: 'folder', id: 'cardio' }, 'PNEUMOLOGIA')).rejects.toBeInstanceOf(SameNameError);
  expect(await repo.rename({ kind: 'folder', id: 'cardio' }, 'CARDIOLOGIA')).toBe('CARDIOLOGIA');
});

it('fora das pastas escolhidas não cria, não renomeia e não muda a cor', async () => {
  const before = drive.calls.length;
  await expect(repo.createFolder('X', 'pessoal')).rejects.toBeInstanceOf(OutOfScopeError);
  await expect(repo.rename({ kind: 'pdf', id: 'rg' }, 'Y')).rejects.toBeInstanceOf(OutOfScopeError);
  await expect(repo.paintFolder('pessoal', '#4a7ec6')).rejects.toBeInstanceOf(OutOfScopeError);
  expect(drive.calls.slice(before).filter((c) => /label|createFolder/.test(c))).toEqual([]);
  expect(drive.files.get('rg')!.meta.name).toBe('RG.pdf');
});

it('renomear um PDF vale no Drive e em tudo o que o aparelho guarda, sem mexer no conteúdo', async () => {
  await repo.list('cardio');
  await repo.open('aula');
  const ref = { id: 'aula', name: 'Aula 1.pdf', parentId: 'cardio', modifiedTime: '', rootId: 'raiz', path: ['Medicina', 'Cardiologia'] };
  await store.touchRecent(ref);
  await store.toggleFavorite(ref);
  const bytes = drive.files.get('aula')!.bytes;
  expect(await repo.rename({ kind: 'pdf', id: 'aula' }, 'Insuficiência cardíaca')).toBe('Insuficiência cardíaca.pdf');
  const name = 'Insuficiência cardíaca.pdf';
  expect(drive.files.get('aula')!.meta.name).toBe(name);
  expect(drive.files.get('aula')!.bytes).toBe(bytes);
  expect((await store.getRecents())[0].name).toBe(name);
  expect((await store.getFavorites())[0].name).toBe(name);
  expect((await store.getFileMeta('aula'))!.name).toBe(name);
  expect((await repo.listCached('cardio'))![0].name).toBe(name);
});

it('renomear a pasta escolhida muda o nome dela e o caminho dos recentes', async () => {
  await store.touchRecent({ id: 'aula', name: 'Aula 1.pdf', parentId: 'cardio', modifiedTime: '', rootId: 'raiz', path: ['Medicina', 'Cardiologia'] });
  await repo.rename({ kind: 'folder', id: 'raiz' }, 'Sétimo período');
  expect((await repo.roots())[0].name).toBe('Sétimo período');
  expect((await store.getRecents())[0].path).toEqual(['Sétimo período', 'Cardiologia']);
});

it('sem internet, nada muda no aparelho', async () => {
  await repo.list('raiz');
  await repo.list('cardio');
  drive.offline = true;
  await expect(repo.rename({ kind: 'folder', id: 'cardio' }, 'Outro')).rejects.toThrow();
  await expect(repo.createFolder('Nova', 'cardio')).rejects.toThrow();
  expect((await repo.listCached('raiz'))![0].name).toBe('Cardiologia');
});

it('o nome novo aparece antes de o Drive responder, e volta se ele recusar', async () => {
  await repo.list('raiz');
  await repo.list('cardio');
  const nameNow = async () => (await repo.listCached('raiz'))!.find((e) => e.id === 'cardio')!.name;
  const seen: string[] = [];
  await repo.rename({ kind: 'folder', id: 'cardio' }, 'Coração', (name) => seen.push(name, drive.files.get('cardio')!.meta.name));
  expect(seen).toEqual(['Coração', 'Cardiologia']);
  expect(await nameNow()).toBe('Coração');
  expect(drive.files.get('cardio')!.meta.name).toBe('Coração');
  drive.offline = true;
  await expect(repo.rename({ kind: 'folder', id: 'cardio' }, 'Outro', (name) => seen.push(name))).rejects.toThrow();
  expect(seen.at(-1)).toBe('Outro');
  expect(await nameNow()).toBe('Coração');
  // Nome repetido é recusado antes de qualquer mudança.
  drive.offline = false;
  await repo.createFolder('Pulmão', 'raiz');
  await expect(repo.rename({ kind: 'folder', id: 'cardio' }, 'pulmão', (name) => seen.push(`!${name}`))).rejects.toBeInstanceOf(SameNameError);
  expect(seen.some((s) => s.startsWith('!'))).toBe(false);
});
