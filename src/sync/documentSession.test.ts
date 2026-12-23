/** Regressões de perda de anotações, com a sessão de verdade (a mesma que o leitor usa). */
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentStore } from '../annotations/documentStore';
import type { Annotation } from '../annotations/model';
import { applyChanges, extractAnnotations, ProtectedPdfError, type ExtractedAnnotation } from '../annotations/pdfAnnotations';
import { LibraryRepository } from '../repo/libraryRepository';
import { LocalStore } from '../storage/localStore';
import { FakeDrive } from '../test/fakeDrive';
import { directEngine, makeInk, makePdf, uniqueDbName } from '../test/fixtures';
import { DocumentSession, type Viewer } from './documentSession';
import { SaveService } from './saveService';

type Doc = { pages: number; destroyed: boolean };
let drive: FakeDrive;
let store: LocalStore;
let repo: LibraryRepository;
let saver: SaveService;
let extract: (b: Uint8Array) => Promise<ExtractedAnnotation[]>;
let sessions: DocumentSession<Doc>[];

const viewer: Viewer<Doc> = {
  load: async (b) => ({ pages: (await PDFDocument.load(b)).getPageCount(), destroyed: false }),
  pageCount: (d) => d.pages,
  pageSizes: async (d) => Array.from({ length: d.pages }, () => ({ width: 595, height: 842 })),
  completeSizes: async () => null,
  extract: (b) => extract(b),
  apply: async (b, c, sheets) => (await applyChanges(b, c.upserts, c.deletes, sheets)).bytes,
  hide: () => undefined,
  destroy: (d) => (d.destroyed = true),
};

const inDrive = async (id = 'pdf1') => (await extractAnnotations(drive.files.get(id)!.bytes)).map((e) => e.annotation.id).sort();
const ids = (...list: { id: string }[]) => list.map((a) => a.id).sort();
const other = async (upserts: Annotation[], deletes: { id: string }[] = []) =>
  drive.touchRemotely('pdf1', (await applyChanges(drive.files.get('pdf1')!.bytes, upserts, deletes)).bytes);

function open(uploadIdleMs = 1e9) {
  const s = new DocumentSession<Doc>('pdf1', { repo, store, saver, viewer, quietMs: 0, uploadIdleMs });
  sessions.push(s);
  return s;
}
async function opened(uploadIdleMs?: number) {
  const s = open(uploadIdleMs);
  await s.ready;
  return { s, ink: s.getState().loaded!.ink };
}
/** Desliga e liga o app: só vale o que está no aparelho e no Drive. */
function restart() {
  sessions.forEach((s) => s.close());
  repo = new LibraryRepository(drive, store);
  saver = new SaveService(drive, store, repo.guard, directEngine);
}

beforeEach(async () => {
  drive = new FakeDrive();
  store = await LocalStore.open(uniqueDbName());
  sessions = [];
  extract = extractAnnotations;
  drive.addFolder('raiz', 'Medicina');
  drive.addPdf('pdf1', 'Cardio.pdf', 'raiz', await makePdf(2));
  await store.setRoots([{ id: 'raiz', name: 'Medicina' }]);
  restart();
});
afterEach(async () => {
  sessions.forEach((s) => s.close());
  await new Promise((r) => setTimeout(r, 20));
  store.close();
});

describe('escrever antes de o PDF terminar de ser lido', () => {
  async function whileReading(): Promise<{ s: DocumentSession<Doc>; ink: DocumentStore; finish: () => void }> {
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    extract = async (b) => {
      await gate;
      return extractAnnotations(b);
    };
    const s = open();
    await vi.waitFor(() => expect(s.getState().loaded).toBeTruthy());
    return { s, ink: s.getState().loaded!.ink, finish };
  }

  it('grava na hora e continua gravado depois da leitura', async () => {
    const { s, ink, finish } = await whileReading();
    const a = makeInk(0);
    ink.add(a);
    await s.saveLocal();
    expect((await store.getPending('pdf1'))?.upserts).toEqual([a]);
    finish();
    await s.ready;
    await s.upload();
    expect(await inDrive()).toEqual(ids(a));
  });

  it('o traço feito logo antes de a leitura acabar também é gravado', async () => {
    const { s, ink, finish } = await whileReading();
    const a = makeInk(0);
    ink.add(a);
    finish();
    await s.ready;
    expect((await store.getPending('pdf1'))?.upserts).toEqual([a]);
  });

  it('junta com o rascunho de uma sessão anterior, sem apagá-lo', async () => {
    const before = makeInk(0);
    const first = await opened();
    first.ink.add(before);
    await first.s.saveLocal();
    restart();
    const { s, ink, finish } = await whileReading();
    const a = makeInk(1);
    ink.add(a);
    await s.saveLocal();
    expect((await store.getPending('pdf1'))?.upserts.map((u) => u.id).sort()).toEqual(ids(before, a));
    // Envio com a leitura ainda em andamento.
    await s.upload();
    finish();
    await s.ready;
    await s.upload();
    expect(ids(...ink.all())).toEqual(ids(before, a));
    expect(await inDrive()).toEqual(ids(before, a));
    expect(await store.getPending('pdf1')).toBeUndefined();
  });
});

describe('mudar durante um envio', () => {
  it('desfazer um apagar durante o envio: a anotação continua no Drive', async () => {
    const a = makeInk(0);
    await other([a]);
    const { s, ink } = await opened();
    ink.remove([a.id]);
    drive.duringUpload = async () => {
      drive.duringUpload = null;
      ink.undo();
      await s.saveLocal();
    };
    await s.upload();
    expect(ink.get(a.id)).toBeTruthy();
    expect(await inDrive()).toEqual(ids(a));
    expect(await store.getPending('pdf1')).toBeUndefined();
  });

  it('desfazer um traço durante o envio dele: some do Drive', async () => {
    const { s, ink } = await opened();
    ink.add(makeInk(0));
    drive.duringUpload = async () => {
      drive.duringUpload = null;
      ink.undo();
      await s.saveLocal();
    };
    await s.upload();
    expect(ink.all()).toEqual([]);
    expect(await inDrive()).toEqual([]);
    expect(await store.getPending('pdf1')).toBeUndefined();
  });

  it('o mesmo, com o app fechado no meio do envio', async () => {
    const { s, ink } = await opened();
    ink.add(makeInk(0));
    drive.duringUpload = async () => {
      drive.duringUpload = null;
      ink.undo();
      s.close();
    };
    await s.upload();
    expect(await inDrive()).toEqual([]);
  });

  it('a confirmação se perde e o traço é apagado depois: some do Drive, mesmo reabrindo o app', async () => {
    const a = makeInk(0);
    const first = await opened();
    first.ink.add(a);
    drive.loseNextResponse = true;
    await first.s.upload();
    expect(await inDrive()).toEqual(ids(a));
    restart();
    const { s, ink } = await opened();
    ink.remove([a.id]);
    await s.upload();
    expect(await inDrive()).toEqual([]);
  });

  it('fechar e reabrir durante o envio não perde nem ressuscita nada', async () => {
    const a = makeInk(0);
    const b = makeInk(1);
    const first = await opened();
    first.ink.add(a);
    let second!: DocumentSession<Doc>;
    drive.duringUpload = async () => {
      drive.duringUpload = null;
      first.s.close();
      second = open();
      await second.ready;
      second.getState().loaded!.ink.remove([a.id]);
      second.getState().loaded!.ink.add(b);
    };
    await first.s.upload();
    await second.upload();
    expect(await inDrive()).toEqual(ids(b));
  });
});

describe('conflito', () => {
  it('o traço feito durante a criação da cópia vai para a cópia', async () => {
    const { s, ink } = await opened();
    const d = await PDFDocument.load(drive.files.get('pdf1')!.bytes);
    d.addPage();
    drive.touchRemotely('pdf1', await d.save());
    const a = makeInk(0);
    const late = makeInk(0);
    ink.add(a);
    const create = drive.createFile.bind(drive);
    drive.createFile = async (...args) => {
      ink.add(late);
      await s.saveLocal();
      return create(...args);
    };
    await s.upload();
    const copy = [...drive.files.values()].find((f) => f.meta.name === 'Cardio - conflito.pdf')!;
    expect(await inDrive(copy.meta.id)).toEqual(ids(a, late));
    expect(await inDrive('pdf1')).toEqual([]);
    expect(await store.listPending()).toEqual([]);
    expect(s.getState().status.kind).not.toBe('error');
  });
});

describe('versão nova do Drive', () => {
  it('troca por trás, sem passar por "Abrindo", mantendo o que foi escrito no meio', async () => {
    const { s, ink } = await opened();
    const theirs = makeInk(1);
    const mine = makeInk(0);
    await other([theirs]);
    const seen: boolean[] = [];
    s.subscribe(() => seen.push(s.getState().loaded !== null));
    const oldDoc = s.getState().loaded!.doc;
    extract = async (b) => {
      ink.add(mine); // escreveu enquanto a versão nova era preparada
      return extractAnnotations(b);
    };
    await s.refresh();
    expect(seen).not.toContain(false);
    expect(s.getState().loaded!.doc).not.toBe(oldDoc);
    expect(ids(...ink.all())).toEqual(ids(theirs, mine));
    expect((await store.getPending('pdf1'))?.upserts.map((u) => u.id)).toEqual([mine.id]);
    ink.undo();
    expect(ids(...ink.all())).toEqual(ids(theirs));
    ink.redo();
    await s.upload();
    expect(await inDrive()).toEqual(ids(theirs, mine));
  });

  it('depois de juntar com outro aparelho, a tela mostra os dois mesmo se a primeira busca falhar', async () => {
    const { s, ink } = await opened();
    const theirs = makeInk(1);
    const mine = makeInk(0);
    const more = makeInk(0);
    await other([theirs]);
    ink.add(mine);
    const load = viewer.load;
    viewer.load = async () => {
      throw new TypeError('Failed to fetch');
    };
    await s.upload();
    await s.refresh();
    viewer.load = load;
    ink.add(more);
    await s.sync();
    expect(ids(...ink.all())).toEqual(ids(theirs, mine, more));
    expect(await inDrive()).toEqual(ids(theirs, mine, more));
  });

  it('o que o outro aparelho apagou some daqui; o que apaguei aqui não volta', async () => {
    const [a, b, c] = [makeInk(0), makeInk(0), makeInk(0)];
    await other([a, b, c]);
    const { s, ink } = await opened();
    await other([], [{ id: a.id }]);
    ink.remove([b.id]);
    await s.sync();
    await s.refresh();
    expect(ids(...ink.all())).toEqual(ids(c));
    expect(await inDrive()).toEqual(ids(c));
  });
});

describe('versão nova e envio ao mesmo tempo', () => {
  it('envio durante o preparo da versão nova: descarta a preparada, nada some nem regride', async () => {
    const { s, ink } = await opened();
    const theirs = makeInk(1);
    const mine = makeInk(0);
    await other([theirs]);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let waiting = false;
    extract = async (b) => {
      if (!waiting) {
        waiting = true;
        await gate;
      }
      return extractAnnotations(b);
    };
    const refreshing = s.refresh();
    await vi.waitFor(() => expect(waiting).toBe(true));
    ink.add(mine);
    await s.upload();
    release();
    await refreshing;
    expect(ids(...ink.all())).toEqual(ids(theirs, mine));
    expect((await store.getFileMeta('pdf1'))!.modifiedTime).toBe(drive.files.get('pdf1')!.meta.modifiedTime);
    drive.offline = true;
    restart();
    expect(ids(...(await opened()).ink.all())).toEqual(ids(theirs, mine));
  });

  it('envio que termina enquanto o PDF ainda abre: apagar depois vale', async () => {
    const a = makeInk(0);
    const first = await opened();
    first.ink.add(a);
    await first.s.saveLocal();
    restart();
    const { load } = viewer;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let loading = false;
    viewer.load = async (b) => {
      loading = true;
      await gate;
      return load(b);
    };
    try {
      const s = open();
      await vi.waitFor(() => expect(loading).toBe(true));
      await saver.flush('pdf1');
      release();
      await s.ready;
      s.getState().loaded!.ink.remove([a.id]);
      await s.sync();
      await s.refresh();
      expect(s.getState().loaded!.ink.all()).toEqual([]);
      expect(await inDrive()).toEqual([]);
    } finally {
      viewer.load = load;
    }
  });

  it('sem mudança no Drive, a consulta não baixa nada', async () => {
    const { s } = await opened();
    drive.calls = [];
    await s.refresh();
    expect(drive.calls).toEqual(['get:pdf1']);
  });
});

it('grifo de outro programa: apagar, desfazer e apagar de novo, enviando a cada vez', async () => {
  const d = await PDFDocument.load(drive.files.get('pdf1')!.bytes);
  const annot = { Type: 'Annot', Subtype: 'Highlight', Rect: [10, 10, 100, 30], QuadPoints: [10, 30, 100, 30, 10, 10, 100, 10], C: [1, 1, 0], F: 4 };
  d.getPage(0).node.addAnnot(d.context.register(d.context.obj(annot)));
  drive.touchRemotely('pdf1', await d.save());
  const { s, ink } = await opened();
  const { id } = ink.all()[0];
  ink.remove([id]);
  await s.upload();
  expect(await inDrive()).toEqual([]);
  ink.undo();
  await s.upload();
  expect(await inDrive()).toEqual([id]);
  ink.remove([id]);
  await s.upload();
  expect(await inDrive()).toEqual([]);
});

describe('erros do Drive', () => {
  const errors: [number, string, RegExp][] = [
    [404, 'error', /não existe mais/],
    [403, 'error', /não deixa/],
    [401, 'error', /Google/],
    [429, 'local', /tente de novo/],
    [500, 'local', /tente de novo/],
  ];

  it.each(errors)('%i ao enviar: a anotação fica no aparelho e vai quando o erro passa', async (status, kind) => {
    const { s, ink } = await opened();
    const a = makeInk(0);
    ink.add(a);
    drive.failWith.set('*', { status });
    expect((await s.upload())?.kind).toBe('error');
    expect(s.getState().status.kind).toBe(kind);
    expect((await store.getPending('pdf1'))?.upserts).toEqual([a]);
    drive.failWith.clear();
    await s.upload();
    expect(await inDrive()).toEqual(ids(a));
  });

  it.each(errors)('%i ao abrir: explica se não está guardado; se está, abre do mesmo jeito', async (status, _kind, message) => {
    drive.failWith.set('*', { status });
    const s = open();
    await s.ready;
    expect(s.getState().loadError).toMatch(message);
    drive.failWith.clear();
    await opened();
    drive.failWith.set('*', { status });
    restart();
    expect((await opened()).s.getState().loadError).toBeNull();
  });
});

describe('PDF que perdeu páginas', () => {
  it('sem a versão antiga guardada: abre só para ler e mantém a anotação pendente', async () => {
    const late = makeInk(1);
    const first = await opened();
    first.ink.add(late);
    await first.s.saveLocal();
    drive.touchRemotely('pdf1', await makePdf(1));
    await store.deleteCached(['pdf1']);
    restart();
    const { s } = await opened();
    expect(s.getState().readOnly).toMatch(/perdeu páginas/);
    expect((await store.getPending('pdf1'))?.upserts).toEqual([late]);
    expect(drive.calls.some((c) => c.startsWith('update') || c.startsWith('create'))).toBe(false);
  });
});

describe('PDF que não aceita gravação', () => {
  it('protegido de verdade: abre para leitura e o Drive não é tocado', async () => {
    const d = await PDFDocument.create();
    d.addPage();
    d.context.trailerInfo.Encrypt = d.context.register(d.context.obj({ Filter: 'Standard' }));
    drive.touchRemotely('pdf1', await d.save({ useObjectStreams: false }));
    const { load } = viewer;
    viewer.load = async () => ({ pages: 1, destroyed: false }); // o pdf.js abre estes
    try {
      const { s, ink } = await opened();
      expect(s.getState().readOnly).toMatch(/protegido/);
      ink.add(makeInk(0));
      await s.upload();
      expect(s.getState().status).toMatchObject({ kind: 'error', message: expect.stringMatching(/protegido/) });
      expect(drive.calls.some((c) => c.startsWith('update'))).toBe(false);
    } finally {
      viewer.load = load;
    }
  });

  it('danificado: explica em vez de abrir', async () => {
    const { load } = viewer;
    viewer.load = async () => {
      throw Object.assign(new Error('Invalid PDF structure.'), { name: 'InvalidPDFException' });
    };
    try {
      const s = open();
      await s.ready;
      expect(s.getState().loadError).toMatch(/danificado/);
    } finally {
      viewer.load = load;
    }
  });

  it('abre para leitura, com o motivo', async () => {
    extract = async () => {
      throw new ProtectedPdfError();
    };
    const { s, ink } = await opened();
    expect(s.getState().readOnly).toMatch(/protegido/);
    expect(s.getState().status.kind).toBe('error');
    // Se mesmo assim algo for escrito, fica no aparelho.
    ink.add(makeInk(0));
    await s.saveLocal();
    expect((await store.getPending('pdf1'))?.upserts).toHaveLength(1);
  });
});

describe('sem internet', () => {
  it('abre a cópia guardada, anota, e envia quando a internet volta', async () => {
    await opened();
    restart();
    drive.offline = true;
    drive.calls = [];
    const { s, ink } = await opened();
    expect(s.getState().loadError).toBeNull();
    expect(drive.calls).toEqual([]); // abrir não espera a rede
    const a = makeInk(0);
    ink.add(a);
    expect((await s.upload())?.kind).toBe('error');
    expect(s.getState().status.kind).toBe('local');
    restart();
    const again = await opened();
    expect(ids(...again.ink.all())).toEqual(ids(a));
    drive.offline = false;
    await again.s.sync();
    expect(await inDrive()).toEqual(ids(a));
    expect(await store.listPending()).toEqual([]);
  });

  it('sessão do Google vencida também não impede ler e escrever', async () => {
    await opened();
    drive.failWith.set('*', { status: 401 });
    const { s, ink } = await opened();
    ink.add(makeInk(0));
    await s.upload();
    expect(s.getState().status).toMatchObject({ kind: 'error', needsLogin: true });
    expect((await store.getPending('pdf1'))?.upserts).toHaveLength(1);
  });

  it('grava sozinho logo depois da mudança', async () => {
    const { ink } = await opened();
    ink.add(makeInk(0));
    await vi.waitFor(async () => expect(await store.getPending('pdf1')).toBeDefined(), { timeout: 900 });
  });
});

it('trocar de aba antes de o PDF ser lido não o abre à toa na memória', async () => {
  await opened();
  const load = vi.spyOn(viewer, 'load');
  const s = open();
  s.close();
  await s.ready;
  expect(load).not.toHaveBeenCalled();
  load.mockRestore();
});

describe('anotações já lidas ficam guardadas', () => {
  let reads: number;
  let hidden: { refs: string[]; onScreen: boolean }[];
  const original = viewer.hide;
  beforeEach(() => {
    reads = 0;
    hidden = [];
    extract = async (b) => {
      reads++;
      return extractAnnotations(b);
    };
    viewer.hide = (_doc, refs) => void hidden.push({ refs, onScreen: !!sessions.at(-1)?.getState().loaded });
  });
  afterEach(() => void (viewer.hide = original));
  const settled = () => new Promise((r) => setTimeout(r, 20));

  it('reabrir a mesma versão não relê o PDF, e esconde as anotações antes de desenhar', async () => {
    const a = makeInk(0);
    await other([a]);
    await opened();
    await settled();
    expect(reads).toBe(1);
    restart();
    const { s, ink } = await opened();
    expect(reads).toBe(1);
    expect(ids(...ink.all())).toEqual([a.id]);
    expect(hidden.at(-1)).toMatchObject({ onScreen: false });
    expect(hidden.at(-1)!.refs).toHaveLength(1);
    expect(s.getState().hiddenPages.size).toBe(0);
  });

  it('continua juntando com o que falta enviar, e o que é escrito em seguida chega ao Drive', async () => {
    const [a, b, c] = [makeInk(0), makeInk(1), makeInk(0)];
    await other([a]);
    const first = await opened();
    await settled();
    first.ink.add(b);
    first.ink.remove([a.id]);
    await first.s.saveLocal();
    restart();
    const { s, ink } = await opened();
    expect(reads).toBe(1);
    expect(ids(...ink.all())).toEqual([b.id]);
    ink.add(c);
    await s.upload();
    expect(await inDrive()).toEqual(ids(b, c));
  });

  it('versão nova do arquivo é lida de novo', async () => {
    const [a, b] = [makeInk(0), makeInk(1)];
    await other([a]);
    await opened();
    await settled();
    await other([b]);
    restart();
    const { s, ink } = await opened();
    await s.refresh();
    expect(ids(...ink.all())).toEqual(ids(a, b));
    expect(reads).toBe(2);
  });

  it('PDF tirado do aparelho leva as anotações lidas junto', async () => {
    await other([makeInk(0)]);
    await opened();
    await settled();
    const meta = (await store.getFileMeta('pdf1'))!;
    expect(await store.getRead('pdf1', meta.modifiedTime, meta.size)).toHaveLength(1);
    expect(await store.getRead('pdf1', meta.modifiedTime, meta.size + 1)).toBeNull();
    await store.deleteCached(['pdf1']);
    expect(await store.getRead('pdf1', meta.modifiedTime, meta.size)).toBeNull();
  });
});
