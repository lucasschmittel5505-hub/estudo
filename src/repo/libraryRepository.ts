/**
 * Camada de repositório: a única porta entre as telas e a origem dos arquivos.
 *
 * Hoje ela espelha as pastas do Google Drive escolhidas pelo usuário. Se a
 * organização mudar no futuro (etiquetas, cadernos próprios), muda só aqui.
 */
import { FOLDER_MIME, type DriveClient, type DriveFile } from '../drive/driveClient';
import type { LocalStore, PendingSave, RootFolder } from '../storage/localStore';
import { TrashedError } from '../sync/errors';
import { nextRevision } from '../sync/revision';
import { OutOfScopeError, ScopeGuard } from './scopeGuard';

export class SameNameError extends Error {
  constructor() {
    super('Já existe algo com esse nome aqui. Escolha outro.');
    this.name = 'SameNameError';
  }
}

export type LibraryEntry =
  | { kind: 'folder'; id: string; name: string }
  | { kind: 'pdf'; id: string; name: string; parentId: string; modifiedTime: string; size?: number; thumbnailLink?: string; /** Caderno: a cor da capa. */ book?: string };

/** Ids reservados no Drive para os próximos cadernos. */
const ID_RESERVE = 'idsReservados';
const RESERVE = 10;

/** Onde a cor da capa fica anotada no arquivo do Drive. */
type PdfItem = Extract<LibraryEntry, { kind: 'pdf' }>;

const BOOK_KEY = 'acantoCapa';
const bookOf = (f: DriveFile) => (/^#[0-9a-f]{6}$/i.test(f.appProperties?.[BOOK_KEY] ?? '') ? f.appProperties![BOOK_KEY] : undefined);

export type OpenedPdf = {
  id: string;
  name: string;
  parentId: string;
  modifiedTime: string;
  bytes: Uint8Array;
  fromCache: boolean;
  pageSizes?: { width: number; height: number }[];
};

function toEntry(f: DriveFile, parentId: string): LibraryEntry {
  if (f.mimeType === FOLDER_MIME) return { kind: 'folder', id: f.id, name: f.name };
  return {
    kind: 'pdf',
    id: f.id,
    name: f.name,
    parentId,
    modifiedTime: f.modifiedTime,
    size: f.size ? Number(f.size) : undefined,
    thumbnailLink: f.thumbnailLink,
    book: bookOf(f),
  };
}

export class LibraryRepository {
  readonly guard: ScopeGuard;
  private thumbUrls = new Map<string, string>();
  private reserving: Promise<string[]> | null = null;

  /** Ordem do que foi feito aqui e das perguntas ao Drive, para uma resposta velha não desfazer o novo. */
  private clock = 0;
  private made = new Map<string, { entry: PdfItem; at: number }>();
  /** Nomes dados aqui. at infinito = o Drive ainda não confirmou. */
  private names = new Map<string, { name: string; at: number }>();

  constructor(
    private drive: DriveClient,
    private store: LocalStore,
  ) {
    this.guard = new ScopeGuard(drive, async () => (await store.getRoots()).map((r) => r.id), store);
  }

  roots(): Promise<RootFolder[]> {
    return this.store.getRoots();
  }

  async addRoot(folder: RootFolder): Promise<void> {
    const roots = await this.store.getRoots();
    if (roots.some((r) => r.id === folder.id)) return;
    await this.store.setRoots([...roots, folder]);
  }

  /** Tira a pasta do app. Não mexe em nada no Drive. */
  async removeRoot(folderId: string): Promise<void> {
    const roots = await this.store.getRoots();
    await this.store.setRoots(roots.filter((r) => r.id !== folderId));
  }

  /** Conteúdo atual de uma pasta no Drive (só dentro das escolhidas). Guarda o resultado no aparelho. */
  async list(folderId: string): Promise<LibraryEntry[]> {
    const roots = await this.store.getRoots();
    if (!roots.some((r) => r.id === folderId)) await this.guard.assertInside(folderId);
    const asked = ++this.clock;
    const before = await this.unsent(folderId);
    const files = await this.drive.listChildren(folderId);
    for (const f of files) this.guard.remember(f.id, f.parents ?? [folderId], false);
    // A resposta é de quando a pergunta saiu: o que mudou aqui de lá para cá vale mais.
    const since = [...this.made.values()].filter((m) => m.at > asked && m.entry.parentId === folderId).map((m) => m.entry);
    const born = new Map([...before, ...since, ...(await this.unsent(folderId))].map((e) => [e.id, e]));
    const there = new Set(files.map((f) => f.id));
    const entries = [...files.map((f) => toEntry(f, folderId)), ...[...born.values()].filter((e) => !there.has(e.id))].map((e) => {
      const named = this.names.get(e.id);
      const name = named && named.at > asked ? named.name : born.get(e.id)?.name;
      return name && name !== e.name ? { ...e, name } : e;
    });
    await this.store.putList(folderId, entries).catch(() => undefined);
    return entries;
  }

  /** PDFs desta pasta que nasceram aqui e ainda não chegaram ao Drive. */
  private async unsent(folderId: string): Promise<PdfItem[]> {
    const out: PdfItem[] = [];
    for (const id of await this.store.pendingIds()) {
      const p = await this.store.getPending(id);
      if (!p?.create || p.parentId !== folderId) continue;
      const meta = await this.store.getFileMeta(id);
      out.push({ kind: 'pdf', id, name: meta?.name ?? p.name, parentId: folderId, modifiedTime: p.baseModifiedTime, size: meta?.size, book: p.create.notes?.[BOOK_KEY] });
    }
    return out;
  }

  /** Troca a lista guardada de uma pasta sem perguntar ao Drive (o que mudou foi feito aqui). */
  private async patchList(folderId: string, change: (list: LibraryEntry[]) => LibraryEntry[]): Promise<void> {
    const list = await this.store.getList<LibraryEntry>(folderId);
    if (list) await this.store.putList(folderId, change(list));
  }

  /** Só mexe numa pasta escolhida ou no que está dentro dela. */
  private async assertManageable(id: string): Promise<void> {
    const roots = await this.store.getRoots();
    if (!roots.some((r) => r.id === id)) await this.guard.assertInside(id);
  }

  /** Cria uma pasta no Drive, dentro de uma das escolhidas. */
  async createFolder(name: string, parentId: string): Promise<{ id: string; name: string }> {
    await this.assertManageable(parentId);
    await this.assertFree(name, parentId, undefined, (e) => e.kind === 'folder');
    const made = await this.drive.createFolder(name, parentId);
    this.guard.remember(made.id, made.parents ?? [parentId]);
    await this.patchList(parentId, (list) => [...list, { kind: 'folder', id: made.id, name: made.name }]);
    return { id: made.id, name: made.name };
  }

  /**
   * Um PDF novo numa das pastas escolhidas. Ele nasce no aparelho, com o id que vai ter no
   * Drive, e abre na hora; o envio cria lá depois. book: cor da capa, se for um caderno.
   */
  async createPdf(wanted: string, parentId: string, bytes: Uint8Array, book?: string): Promise<PdfItem> {
    const roots = await this.store.getRoots();
    if (!roots.some((r) => r.id === parentId) && (await this.guard.isInsideLocally(parentId)) !== true) await this.guard.assertInside(parentId);
    const name = /\.pdf$/i.test(wanted) ? wanted : `${wanted}.pdf`;
    await this.assertFree(name, parentId);
    const id = await this.takeId();
    const modifiedTime = new Date().toISOString();
    const entry = { kind: 'pdf' as const, id, name, parentId, modifiedTime, size: bytes.byteLength, book };
    this.guard.remember(id, [parentId]);
    await this.store.putNew(
      { fileId: id, name, parentId, modifiedTime, bytes },
      {
        fileId: id,
        name,
        parentId,
        baseModifiedTime: modifiedTime,
        create: { notes: book ? { [BOOK_KEY]: book } : undefined },
        upserts: [],
        deletes: [],
        revision: nextRevision(),
        status: 'draft',
        updatedAt: Date.now(),
      },
    );
    this.made.set(id, { entry, at: ++this.clock });
    await this.patchList(parentId, (list) => [...list.filter((e) => e.id !== id), entry]);
    return entry;
  }

  /** Um id do Drive para um arquivo novo: da reserva, que também vale sem internet. */
  private async takeId(): Promise<string> {
    const [id, ...left] = await this.reserve(1);
    await this.store.setSetting(ID_RESERVE, left);
    if (left.length < RESERVE / 2) void this.reserve().catch(() => undefined);
    return id;
  }

  /** Outra conta pode entrar: os ids reservados para esta não servem. */
  dropReserve(): Promise<void> {
    return this.store.setSetting(ID_RESERVE, []);
  }

  /** Deixa ids prontos para os próximos cadernos. */
  async reserve(least = RESERVE / 2): Promise<string[]> {
    const have = await this.store.getSetting<string[]>(ID_RESERVE, []);
    if (have.length >= least) return have;
    this.reserving ??= this.drive.reserveIds(RESERVE).finally(() => (this.reserving = null));
    const more = await this.reserving;
    const now = await this.store.getSetting<string[]>(ID_RESERVE, []);
    const all = [...now, ...more.filter((id) => !now.includes(id))];
    await this.store.setSetting(ID_RESERVE, all);
    return all;
  }

  /**
   * Troca o nome no Drive e em tudo o que o aparelho guarda. PDFs continuam terminando em
   * ".pdf". early: o nome já vale no aparelho, antes de o Drive responder; se ele recusar,
   * o antigo volta e o erro sai daqui.
   */
  async rename(entry: { kind: 'folder' | 'pdf'; id: string }, wanted: string, early?: (name: string) => void): Promise<string> {
    const name = entry.kind === 'pdf' && !/\.pdf$/i.test(wanted) ? `${wanted}.pdf` : wanted;
    // Ainda não existe no Drive: vai nascer lá com o nome novo.
    if (!(await this.store.getPending(entry.id))?.create) {
      await this.assertManageable(entry.id);
      const [parent] = (await this.store.getParents(entry.id)) ?? [];
      if (entry.kind === 'folder') {
        if (parent) await this.assertFree(name, parent, entry.id, (e) => e.kind === 'folder');
      }
      const old = parent && (await this.store.getList<LibraryEntry>(parent))?.find((e) => e.id === entry.id)?.name;
      if (early && old) {
        this.names.set(entry.id, { name, at: Infinity });
        await this.store.renameEverywhere(entry.id, name);
        early(name);
      }
      try {
        await this.drive.updateLabel(entry.id, { name });
      } catch (err) {
        this.names.delete(entry.id);
        if (early && old) await this.store.renameEverywhere(entry.id, old);
        throw err;
      }
    }
    this.names.set(entry.id, { name, at: ++this.clock });
    await this.store.renameEverywhere(entry.id, name);
    return name;
  }

  /**
   * O Drive aceita nomes iguais, mas aqui eles ficariam sem como distinguir. Vale a lista que
   * está na tela; só uma pasta nunca vista é perguntada ao Drive.
   */
  private async assertFree(name: string, parentId: string, except?: string, among: (e: LibraryEntry) => boolean = () => true): Promise<void> {
    const same = (s: string) => s.trim().toLocaleLowerCase('pt-BR');
    const there = (await this.store.getList<LibraryEntry>(parentId)) ?? (await this.list(parentId));
    if (there.some((f) => f.id !== except && among(f) && same(f.name) === same(name))) throw new SameNameError();
  }

  /** Cor da pasta também no Drive. */
  async paintFolder(id: string, color: string): Promise<void> {
    await this.assertManageable(id);
    await this.drive.updateLabel(id, { folderColorRgb: color });
  }

  /** O que a pasta tinha da última vez (sem internet). null = nunca foi vista neste aparelho. */
  async listCached(folderId: string): Promise<LibraryEntry[] | null> {
    const roots = await this.store.getRoots();
    if (!roots.some((r) => r.id === folderId) && !(await this.guard.isInsideLocally(folderId))) return null;
    return (await this.store.getList<LibraryEntry>(folderId)) ?? null;
  }

  /** Nome de uma pasta, para o usuário poder adicioná-la de novo. */
  async folder(id: string): Promise<RootFolder> {
    return { id, name: (await this.drive.getFile(id)).name };
  }

  /** Só pastas, em qualquer lugar do Drive: usado na tela de escolher pastas. */
  async browseFolders(folderId: string): Promise<{ id: string; name: string }[]> {
    const files = await this.drive.listChildren(folderId, { foldersOnly: true });
    return files.map((f) => ({ id: f.id, name: f.name }));
  }

  /** Dados atuais do arquivo no Drive (sem baixar), para saber se chegou versão nova. */
  async peek(fileId: string): Promise<DriveFile> {
    const meta = await this.drive.getFile(fileId);
    this.guard.remember(fileId, meta.parents);
    await this.guard.assertInside(fileId);
    if (meta.trashed) throw new TrashedError();
    return meta;
  }

  /** Baixa a versão atual, sem guardar no aparelho. */
  async download(meta: DriveFile): Promise<OpenedPdf> {
    await this.guard.assertInside(meta.id);
    const bytes = await this.drive.download(meta.id);
    return { id: meta.id, name: meta.name, parentId: meta.parents?.[0] ?? '', modifiedTime: meta.modifiedTime, bytes, fromCache: false };
  }

  /**
   * Abre a cópia guardada no aparelho, junto com as mudanças ainda não enviadas, sem
   * usar a internet. null = não está guardado (ou não dá para saber se pode abrir).
   */
  async openLocal(fileId: string): Promise<{ pdf: OpenedPdf; pending?: PendingSave } | null> {
    let allowed = await this.guard.isInsideLocally(fileId);
    if (allowed === null) {
      // PDFs guardados antes desta versão: vale a pasta de onde foram abertos.
      const roots = new Set((await this.store.getRoots()).map((r) => r.id));
      const recent = (await this.store.getRecents()).find((r) => r.id === fileId);
      allowed = !!recent?.rootId && roots.has(recent.rootId);
      if (!allowed) return null;
    }
    if (!allowed) throw new OutOfScopeError();
    const { file, pending } = await this.store.readForOpen(fileId);
    if (!file) return null;
    void this.store.patchFileMeta(fileId, { lastOpened: Date.now() });
    const { name = pending?.name ?? '', parentId = pending?.parentId ?? '', modifiedTime, bytes, pageSizes } = file;
    return { pdf: { id: fileId, name, parentId, modifiedTime, bytes, fromCache: true, pageSizes }, pending };
  }

  /** A versão deste PDF na lista guardada da pasta dele. undefined também se não for certo que ele está numa pasta escolhida. */
  private async listedVersion(fileId: string): Promise<string | undefined> {
    if ((await this.guard.isInsideLocally(fileId)) !== true) return undefined;
    for (const parent of (await this.store.getParents(fileId)) ?? []) {
      const found = (await this.store.getList<LibraryEntry>(parent))?.find((e) => e.id === fileId);
      if (found?.kind === 'pdf') return found.modifiedTime;
    }
    return undefined;
  }

  /** Abre a versão mais nova do Drive: usa a cópia do aparelho se for a mesma. */
  async open(fileId: string): Promise<OpenedPdf> {
    const known = await this.store.getFileMeta(fileId);
    // Já se sabe que falta baixar: começa junto com a pergunta ao Drive, e não depois dela.
    const listed = await this.listedVersion(fileId).catch(() => undefined);
    const early = listed && listed !== known?.modifiedTime ? this.drive.download(fileId).catch(() => null) : null;
    const meta = await this.peek(fileId);
    const parentId = meta.parents?.[0] ?? '';
    const cached = known?.modifiedTime === meta.modifiedTime ? await this.store.getCachedFile(fileId) : undefined;
    if (cached) {
      void this.store.patchFileMeta(fileId, { lastOpened: Date.now(), name: meta.name, parentId });
      const { modifiedTime, bytes, pageSizes } = cached;
      return { id: fileId, name: meta.name, parentId, modifiedTime, bytes, fromCache: true, pageSizes };
    }
    // Só serve se a versão continua a mesma: senão os bytes podem ser de antes da mudança.
    const bytes = early && listed === meta.modifiedTime ? await early : null;
    const opened: OpenedPdf = bytes ? { id: fileId, name: meta.name, parentId, modifiedTime: meta.modifiedTime, bytes, fromCache: false } : await this.download(meta);
    await this.keep(opened, known?.modifiedTime);
    return opened;
  }

  /**
   * Guarda no aparelho um PDF baixado, se a cópia daqui ainda for a de antes do download
   * (expected). stale = outra versão entrou no meio e foi mantida; full = falta espaço.
   */
  async keep(pdf: OpenedPdf, expected: string | undefined, unlessPending = false): Promise<'kept' | 'stale' | 'full'> {
    const { id: fileId, name, parentId, modifiedTime, bytes, pageSizes } = pdf;
    try {
      const kept = await this.store.putDownloaded({ fileId, name, parentId, modifiedTime, bytes, pageSizes }, expected, unlessPending);
      return kept ? 'kept' : 'stale';
    } catch (err) {
      console.warn('Não deu para guardar o PDF no aparelho', err);
      return 'full';
    }
  }

  /** A capa, se já foi mostrada nesta sessão do app (sem esperar o banco). */
  knownThumb = (id: string): string | null => this.thumbUrls.get(id) ?? null;

  /** Capa guardada no aparelho (feita quando o PDF é aberto), ou null. */
  async thumb(entry: { id: string }): Promise<string | null> {
    const known = this.thumbUrls.get(entry.id);
    if (known) return known;
    const saved = await this.store.getThumb(entry.id).catch(() => undefined);
    if (!saved) return null;
    // Outra chamada pode ter criado o endereço enquanto esta lia o banco.
    const url = this.thumbUrls.get(entry.id) ?? URL.createObjectURL(saved.blob);
    this.thumbUrls.set(entry.id, url);
    return url;
  }
}
