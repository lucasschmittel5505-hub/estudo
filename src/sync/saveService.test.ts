import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { extractAnnotations } from '../annotations/pdfAnnotations';
import { HttpDriveClient } from '../drive/driveClient';
import { ScopeGuard } from '../repo/scopeGuard';
import { LocalStore } from '../storage/localStore';
import { FakeDrive } from '../test/fakeDrive';
import { makeInk, makePdf, uniqueDbName } from '../test/fixtures';
import { conflictName, SaveService, type SaveTarget } from './saveService';

let drive: FakeDrive;
let store: LocalStore;
let service: SaveService;
let target: SaveTarget;

const idsIn = async (fileId: string) => (await extractAnnotations(drive.files.get(fileId)!.bytes)).map((e) => e.annotation.id);

beforeEach(async () => {
  drive = new FakeDrive();
  store = await LocalStore.open(uniqueDbName());
  drive.addFolder('raiz', 'Medicina');
  drive.addFolder('fora', 'Pessoal');
  const meta = drive.addPdf('pdf1', 'Cardio.pdf', 'raiz', await makePdf(2));
  await store.setRoots([{ id: 'raiz', name: 'Medicina' }]);
  const guard = new ScopeGuard(drive, async () => (await store.getRoots()).map((r) => r.id));
  service = new SaveService(drive, store, guard);
  target = { fileId: 'pdf1', name: 'Cardio.pdf', parentId: 'raiz', baseModifiedTime: meta.modifiedTime };
});

afterEach(() => store.close());

describe('salvar no aparelho e enviar ao Drive', () => {
  it('guarda a cópia local e só a apaga depois que o Drive confirma', async () => {
    const a = makeInk(0);
    await service.saveDraft(target, [a], 'replace', 1);
    expect((await store.getPending('pdf1'))?.annotations).toHaveLength(1);

    const result = await service.flush('pdf1');

    expect(result.kind).toBe('saved');
    expect(await store.getPending('pdf1')).toBeUndefined();
    expect(await idsIn('pdf1')).toEqual([a.id]);
    expect((await store.getCachedFile('pdf1'))?.modifiedTime).toBe(drive.files.get('pdf1')!.meta.modifiedTime);
  });

  it('apagar uma anotação antiga e salvar tira ela do PDF', async () => {
    const a = makeInk(0);
    const b = makeInk(0);
    await service.saveDraft(target, [a, b], 'replace', 1);
    const first = await service.flush('pdf1');
    if (first.kind !== 'saved') throw new Error('esperava salvo');

    await service.saveDraft({ ...target, baseModifiedTime: first.file.modifiedTime }, [b], 'replace', 2);
    expect((await service.flush('pdf1')).kind).toBe('saved');
    expect(await idsIn('pdf1')).toEqual([b.id]);
  });

  it('se o envio falhar, mantém tudo no aparelho com o erro', async () => {
    await service.saveDraft(target, [makeInk(0)], 'replace', 1);
    drive.failNextUpload = new Error('sem internet');

    const result = await service.flush('pdf1');

    expect(result.kind).toBe('error');
    const pending = await store.getPending('pdf1');
    expect(pending?.annotations).toHaveLength(1);
    expect(pending?.status).toBe('error');
    expect(pending?.lastError).toBe('sem internet');

    expect((await service.flush('pdf1')).kind).toBe('saved');
    expect(await store.getPending('pdf1')).toBeUndefined();
  });

  it('não perde mudanças feitas durante um envio', async () => {
    const first = makeInk(0);
    const late = makeInk(1);
    await service.saveDraft(target, [first], 'replace', 1);
    drive.duringUpload = async () => {
      drive.duringUpload = null;
      await service.saveDraft(target, [first, late], 'replace', 2);
    };

    await service.flush('pdf1');

    const pending = await store.getPending('pdf1');
    expect(pending?.annotations.map((a) => a.id)).toEqual([first.id, late.id]);
    expect(pending?.baseModifiedTime).toBe(drive.files.get('pdf1')!.meta.modifiedTime);

    expect((await service.flush('pdf1')).kind).toBe('saved');
    expect(await idsIn('pdf1')).toEqual([first.id, late.id]);
  });

  it('modo append nunca apaga anotações que já estão no arquivo', async () => {
    const old = makeInk(0);
    await service.saveDraft(target, [old], 'replace', 1);
    const saved = await service.flush('pdf1');
    if (saved.kind !== 'saved') throw new Error('esperava salvo');

    const fresh = makeInk(0);
    await service.saveDraft({ ...target, baseModifiedTime: saved.file.modifiedTime }, [fresh], 'append', 1);
    await service.flush('pdf1');
    expect(await idsIn('pdf1')).toEqual([old.id, fresh.id]);
  });

  it('em modo append, sem nada novo, não envia nada', async () => {
    await service.saveDraft(target, [], 'append', 0);
    expect((await service.flush('pdf1')).kind).toBe('nothing');
    expect(drive.calls.filter((c) => c.startsWith('update'))).toEqual([]);
  });
});

describe('conflitos', () => {
  it('se o PDF mudou no Drive, cria "<nome> - conflito.pdf" e não toca no original', async () => {
    const originalBytes = drive.files.get('pdf1')!.bytes;
    await service.saveDraft(target, [makeInk(0)], 'replace', 1);
    drive.touchRemotely('pdf1');

    const result = await service.flush('pdf1');

    expect(result.kind).toBe('conflict');
    if (result.kind !== 'conflict') return;
    expect(result.file.name).toBe('Cardio - conflito.pdf');
    expect(result.file.parents).toEqual(['raiz']);
    expect(drive.calls.some((c) => c.startsWith('update'))).toBe(false);
    expect(drive.files.get('pdf1')!.bytes).toBe(originalBytes);
    expect(await store.getPending('pdf1')).toBeUndefined();
  });

  it('monta o nome da cópia de conflito', () => {
    expect(conflictName('Aula 3.pdf')).toBe('Aula 3 - conflito.pdf');
    expect(conflictName('Resumo.PDF')).toBe('Resumo - conflito.pdf');
    expect(conflictName('sem extensao')).toBe('sem extensao - conflito.pdf');
  });
});

describe('segurança', () => {
  it('recusa gravar em arquivo fora das pastas escolhidas', async () => {
    drive.addPdf('pdf-fora', 'Pessoal.pdf', 'fora', await makePdf(1));
    await service.saveDraft({ ...target, fileId: 'pdf-fora', parentId: 'fora' }, [makeInk(0)], 'replace', 1);

    const result = await service.flush('pdf-fora');

    expect(result.kind).toBe('error');
    expect(drive.calls.some((c) => c.startsWith('update') || c.startsWith('create'))).toBe(false);
    expect(await store.getPending('pdf-fora')).toBeDefined();
  });

  it('o cliente do Drive não tem nenhuma operação de apagar', () => {
    const methods = Object.getOwnPropertyNames(HttpDriveClient.prototype);
    expect(methods.filter((m) => /delete|trash|remove|empty/i.test(m))).toEqual([]);
  });
});

describe('cópias locais da versão anterior do app', () => {
  it('são convertidas e enviadas sem apagar nada', async () => {
    const old = makeInk(0);
    // Formato da etapa 1, gravado direto no armazenamento.
    await (store as unknown as { db: { put: (s: string, v: unknown) => Promise<void> } }).db.put('pending', {
      fileId: 'pdf1',
      name: 'Cardio.pdf',
      parentId: 'raiz',
      baseModifiedTime: target.baseModifiedTime,
      strokes: [{ id: old.id, page: 0, tool: 'pen', color: '#000000', width: 1.4, points: old.points, createdAt: 1 }],
      status: 'draft',
      updatedAt: 1,
    });
    const pending = await store.getPending('pdf1');
    expect(pending?.mode).toBe('append');
    expect((await service.flush('pdf1')).kind).toBe('saved');
    expect(await idsIn('pdf1')).toEqual([old.id]);
  });
});
