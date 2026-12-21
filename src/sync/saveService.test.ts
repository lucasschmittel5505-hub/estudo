import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readAppAnnotationIds } from '../annotations/pdfWriter';
import { HttpDriveClient } from '../drive/driveClient';
import { ScopeGuard } from '../repo/scopeGuard';
import { LocalStore } from '../storage/localStore';
import { FakeDrive } from '../test/fakeDrive';
import { makePdf, makeStroke, uniqueDbName } from '../test/fixtures';
import { conflictName, SaveService, type SaveTarget } from './saveService';

let drive: FakeDrive;
let store: LocalStore;
let service: SaveService;
let target: SaveTarget;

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
    const s = makeStroke(0);
    await service.saveDraft(target, [s]);
    expect((await store.getPending('pdf1'))?.strokes).toHaveLength(1);

    const result = await service.flush('pdf1');

    expect(result.kind).toBe('saved');
    expect(await store.getPending('pdf1')).toBeUndefined();
    expect(await readAppAnnotationIds(drive.files.get('pdf1')!.bytes)).toEqual([[s.id], []]);
    const cached = await store.getCachedFile('pdf1');
    expect(cached?.modifiedTime).toBe(drive.files.get('pdf1')!.meta.modifiedTime);
  });

  it('se o envio falhar, mantém os traços no aparelho com o erro', async () => {
    await service.saveDraft(target, [makeStroke(0)]);
    drive.failNextUpload = new Error('sem internet');

    const result = await service.flush('pdf1');

    expect(result.kind).toBe('error');
    const pending = await store.getPending('pdf1');
    expect(pending?.strokes).toHaveLength(1);
    expect(pending?.status).toBe('error');
    expect(pending?.lastError).toBe('sem internet');

    expect((await service.flush('pdf1')).kind).toBe('saved');
    expect(await store.getPending('pdf1')).toBeUndefined();
  });

  it('não perde traços feitos durante um envio', async () => {
    const first = makeStroke(0);
    const late = makeStroke(1);
    await service.saveDraft(target, [first]);
    drive.duringUpload = async () => {
      drive.duringUpload = null;
      await service.saveDraft(target, [first, late]);
    };

    await service.flush('pdf1');

    const pending = await store.getPending('pdf1');
    expect(pending?.strokes.map((s) => s.id)).toEqual([late.id]);
    expect(pending?.baseModifiedTime).toBe(drive.files.get('pdf1')!.meta.modifiedTime);

    expect((await service.flush('pdf1')).kind).toBe('saved');
    expect(await readAppAnnotationIds(drive.files.get('pdf1')!.bytes)).toEqual([[first.id], [late.id]]);
  });

  it('não envia nada quando não há traços', async () => {
    await service.saveDraft(target, []);
    expect((await service.flush('pdf1')).kind).toBe('nothing');
    expect(drive.calls.filter((c) => c.startsWith('update'))).toEqual([]);
  });
});

describe('conflitos', () => {
  it('se o PDF mudou no Drive, cria "<nome> - conflito.pdf" e não toca no original', async () => {
    const originalBytes = drive.files.get('pdf1')!.bytes;
    await service.saveDraft(target, [makeStroke(0)]);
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
    await service.saveDraft({ ...target, fileId: 'pdf-fora', parentId: 'fora' }, [makeStroke(0)]);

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
