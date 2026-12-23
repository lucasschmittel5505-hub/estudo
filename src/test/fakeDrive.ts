import { AuthError } from '../auth/googleAuth';
import { DriveHttpError, FOLDER_MIME, PDF_MIME, type DriveClient, type DriveFile } from '../drive/driveClient';

type Entry = { meta: DriveFile; bytes: Uint8Array; revisions: { id: string; bytes: Uint8Array }[] };

/** Drive de mentira, em memória, que registra cada chamada e simula falhas. */
export class FakeDrive implements DriveClient {
  files = new Map<string, Entry>();
  calls: string[] = [];
  failNextUpload: Error | null = null;
  /** Sem rede: toda chamada falha como o fetch do navegador. */
  offline = false;
  /** Espera antes de responder a cada chamada, em milissegundos. */
  delayMs = 0;
  /** Respostas de erro por arquivo (403, 404, 500...). 401 vale para todos com a chave '*'. */
  failWith = new Map<string, { status: number; reason?: string }>();
  /** O envio chega ao Drive, mas a confirmação se perde no caminho. */
  loseNextResponse = false;
  /** Executado no meio do envio, para simular algo acontecendo durante o upload. */
  duringUpload: (() => Promise<void>) | null = null;
  private clock = 1;
  private nextId = 1;

  private tick() {
    return new Date(Date.UTC(2026, 0, 1, 0, 0, this.clock++)).toISOString();
  }

  addFolder(id: string, name: string, parent?: string) {
    this.files.set(id, {
      meta: { id, name, mimeType: FOLDER_MIME, modifiedTime: this.tick(), parents: parent ? [parent] : [] },
      bytes: new Uint8Array(),
      revisions: [],
    });
  }

  addPdf(id: string, name: string, parent: string, bytes: Uint8Array) {
    this.files.set(id, {
      meta: { id, name, mimeType: PDF_MIME, modifiedTime: this.tick(), parents: [parent], size: String(bytes.byteLength) },
      bytes,
      revisions: [],
    });
    return this.addRevision(id);
  }

  private addRevision(id: string): DriveFile {
    const e = this.files.get(id)!;
    const revision = { id: `r${this.nextId++}`, bytes: e.bytes };
    e.revisions.push(revision);
    e.meta = { ...e.meta, headRevisionId: revision.id, size: String(e.bytes.byteLength) };
    return e.meta;
  }

  /** Simula alguém editando o arquivo em outro aparelho (com bytes, troca o conteúdo). */
  touchRemotely(id: string, bytes?: Uint8Array) {
    const e = this.files.get(id)!;
    if (bytes) e.bytes = bytes;
    e.meta = { ...e.meta, modifiedTime: this.tick() };
    this.addRevision(id);
  }

  private async call(name: string, id: string) {
    this.calls.push(`${name}:${id}`);
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    if (this.offline) throw new TypeError('Failed to fetch');
    const fail = this.failWith.get(id) ?? this.failWith.get('*');
    if (fail?.status === 401) throw new AuthError();
    if (fail) throw new DriveHttpError(fail.status, `Drive: erro (${fail.status})`, fail.reason);
  }

  private get(id: string) {
    const e = this.files.get(id);
    if (!e) throw new DriveHttpError(404, `Drive: não existe: ${id} (404)`);
    return e;
  }

  async listChildren(folderId: string, options: { foldersOnly?: boolean } = {}) {
    await this.call('list', folderId);
    return [...this.files.values()]
      .map((e) => e.meta)
      .filter((m) => m.parents?.includes(folderId) && !m.trashed)
      .filter((m) => !options.foldersOnly || m.mimeType === FOLDER_MIME);
  }

  async getFile(id: string) {
    await this.call('get', id);
    return { ...this.get(id).meta };
  }

  async download(id: string) {
    await this.call('download', id);
    return this.get(id).bytes.slice();
  }

  async updateContent(id: string, bytes: Uint8Array) {
    await this.call('update', id);
    if (this.duringUpload) await this.duringUpload();
    if (this.failNextUpload) {
      const err = this.failNextUpload;
      this.failNextUpload = null;
      throw err;
    }
    const e = this.get(id);
    e.bytes = bytes.slice();
    e.meta = { ...e.meta, modifiedTime: this.tick() };
    const meta = { ...this.addRevision(id) };
    if (this.loseNextResponse) {
      this.loseNextResponse = false;
      throw new TypeError('Failed to fetch');
    }
    return meta;
  }

  async reserveIds(count: number) {
    await this.call('reserve', String(count));
    return Array.from({ length: count }, () => `novo-${this.nextId++}`);
  }

  async createFile(name: string, parentId: string, bytes: Uint8Array, notes?: Record<string, string>, reserved?: string) {
    await this.call('create', name);
    if (this.duringUpload) await this.duringUpload();
    if (reserved && this.files.has(reserved)) throw new DriveHttpError(409, 'Drive: já existe (409)', 'fileIdInUse');
    const id = reserved ?? `novo-${this.nextId++}`;
    this.addPdf(id, name, parentId, bytes.slice());
    const e = this.get(id);
    if (notes) e.meta = { ...e.meta, appProperties: notes };
    if (this.loseNextResponse) {
      this.loseNextResponse = false;
      throw new TypeError('Failed to fetch');
    }
    return { ...e.meta };
  }

  async createFolder(name: string, parentId: string) {
    await this.call('createFolder', name);
    const id = `pasta-${this.nextId++}`;
    this.addFolder(id, name, parentId);
    return { ...this.get(id).meta };
  }

  /** Cor de cada pasta, como o Drive guardaria. */
  colors = new Map<string, string>();

  async updateLabel(id: string, { name, folderColorRgb }: { name?: string; folderColorRgb?: string }) {
    await this.call('label', id);
    const e = this.get(id);
    if (name) e.meta = { ...e.meta, name, modifiedTime: this.tick() };
    if (folderColorRgb) this.colors.set(id, folderColorRgb);
    return { ...e.meta };
  }

  async listRevisions(id: string) {
    await this.call('revisions', id);
    return this.get(id).revisions.map((r) => r.id);
  }

  async downloadRevision(id: string, revisionId: string) {
    await this.call('downloadRevision', id);
    return this.get(id).revisions.find((r) => r.id === revisionId)!.bytes.slice();
  }
}
