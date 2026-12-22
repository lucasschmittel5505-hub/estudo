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

describe('sem internet', () => {
  it('mostra a pasta como estava e abre o PDF guardado, sem falar com o Drive', async () => {
    expect(await repo.listCached('cardio')).toBeNull();
    await repo.list('p7');
    const online = await repo.list('cardio');
    await repo.open('aula');
    repo = new LibraryRepository(drive, store); // app reaberto: nada em memória
    drive.offline = true;
    drive.calls = [];
    expect(await repo.listCached('cardio')).toEqual(online);
    expect((await repo.openLocal('aula'))?.pdf.name).toBe('Aula 1.pdf');
    expect(drive.calls).toEqual([]);
    await expect(repo.list('cardio')).rejects.toThrow();
  });

  it('a trava de pastas também vale: tirou a pasta do app, não abre mais', async () => {
    await repo.open('aula');
    await repo.removeRoot('raiz');
    repo = new LibraryRepository(drive, store);
    await expect(repo.openLocal('aula')).rejects.toBeInstanceOf(OutOfScopeError);
    expect(await repo.listCached('cardio')).toBeNull();
  });

  it('PDF que nunca foi guardado não abre', async () => {
    await repo.list('cardio');
    expect(await repo.openLocal('aula')).toBeNull();
  });
});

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

  it('percebe quando o PDF foi levado para fora das pastas escolhidas', async () => {
    await repo.open('aula');
    drive.files.get('aula')!.meta.parents = ['pessoal'];
    await expect(repo.open('aula')).rejects.toBeInstanceOf(OutOfScopeError);
  });

  it('sem espaço no aparelho, o PDF abre mesmo assim', async () => {
    store.putCachedFile = async () => {
      throw new DOMException('cheio', 'QuotaExceededError');
    };
    expect((await repo.open('aula')).bytes.length).toBeGreaterThan(0);
  });

  it('remover a pasta do app não mexe no Drive', async () => {
    await repo.removeRoot('raiz');
    expect(await repo.roots()).toEqual([]);
    expect(drive.files.has('raiz')).toBe(true);
    await expect(repo.open('aula')).rejects.toBeInstanceOf(OutOfScopeError);
  });
});
