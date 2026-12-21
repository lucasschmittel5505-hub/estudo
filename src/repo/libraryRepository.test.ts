import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { LocalStore } from '../storage/localStore';
import { FakeDrive } from '../test/fakeDrive';
import { makePdf, uniqueDbName } from '../test/fixtures';
import { LibraryRepository } from './libraryRepository';
import { OutOfScopeError } from './scopeGuard';

let drive: FakeDrive;
let store: LocalStore;
let repo: LibraryRepository;

beforeEach(async () => {
  drive = new FakeDrive();
  store = await LocalStore.open(uniqueDbName());
  drive.addFolder('raiz', 'Medicina');
  drive.addFolder('p7', '7º Período', 'raiz');
  drive.addFolder('cardio', 'Cardiologia', 'p7');
  drive.addFolder('pessoal', 'Pessoal');
  drive.addPdf('aula', 'Aula 1.pdf', 'cardio', await makePdf(1));
  drive.addPdf('rg', 'RG.pdf', 'pessoal', await makePdf(1));
  repo = new LibraryRepository(drive, store);
  await repo.addRoot({ id: 'raiz', name: 'Medicina' });
});

afterEach(() => store.close());

describe('biblioteca espelhando o Drive', () => {
  it('lista subpastas e PDFs de uma pasta escolhida', async () => {
    const entries = await repo.list('cardio');
    expect(entries).toEqual([expect.objectContaining({ kind: 'pdf', id: 'aula', name: 'Aula 1.pdf' })]);
  });

  it('abre PDFs em qualquer nível dentro da pasta escolhida', async () => {
    const opened = await repo.open('aula');
    expect(opened.fromCache).toBe(false);
    expect((await repo.open('aula')).fromCache).toBe(true);
  });

  it('baixa de novo quando o PDF mudou no Drive', async () => {
    await repo.open('aula');
    drive.touchRemotely('aula');
    expect((await repo.open('aula')).fromCache).toBe(false);
  });

  it('recusa abrir ou listar o que está fora das pastas escolhidas', async () => {
    await expect(repo.open('rg')).rejects.toBeInstanceOf(OutOfScopeError);
    await expect(repo.list('pessoal')).rejects.toBeInstanceOf(OutOfScopeError);
  });

  it('remover a pasta do app não mexe no Drive', async () => {
    await repo.removeRoot('raiz');
    expect(await repo.roots()).toEqual([]);
    expect(drive.files.has('raiz')).toBe(true);
    await expect(repo.open('aula')).rejects.toBeInstanceOf(OutOfScopeError);
  });
});
