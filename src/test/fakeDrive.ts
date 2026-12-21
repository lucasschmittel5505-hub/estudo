import { FOLDER_MIME, PDF_MIME, type DriveClient, type DriveFile } from '../drive/driveClient';

type Entry = { meta: DriveFile; bytes: Uint8Array };

/** Drive de mentira, em memória, que registra cada chamada. */
export class FakeDrive implements DriveClient {
  files = new Map<string, Entry>();
  calls: string[] = [];
  failNextUpload: Error | null = null;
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
    });
  }

  addPdf(id: string, name: string, parent: string, bytes: Uint8Array) {
    this.files.set(id, { meta: { id, name, mimeType: PDF_MIME, modifiedTime: this.tick(), parents: [parent] }, bytes });
    return this.files.get(id)!.meta;
  }

  /** Simula alguém editando o arquivo em outro aparelho. */
  touchRemotely(id: string) {
    const e = this.files.get(id)!;
    e.meta = { ...e.meta, modifiedTime: this.tick() };
  }

  private get(id: string) {
    const e = this.files.get(id);
    if (!e) throw new Error(`não existe: ${id}`);
    return e;
  }

  async listChildren(folderId: string, options: { foldersOnly?: boolean } = {}) {
    this.calls.push(`list:${folderId}`);
    return [...this.files.values()]
      .map((e) => e.meta)
      .filter((m) => m.parents?.includes(folderId))
      .filter((m) => !options.foldersOnly || m.mimeType === FOLDER_MIME);
  }

  async getFile(id: string) {
    this.calls.push(`get:${id}`);
    return { ...this.get(id).meta };
  }

  async download(id: string) {
    this.calls.push(`download:${id}`);
    return this.get(id).bytes.slice();
  }

  async updateContent(id: string, bytes: Uint8Array) {
    this.calls.push(`update:${id}`);
    if (this.duringUpload) await this.duringUpload();
    if (this.failNextUpload) {
      const err = this.failNextUpload;
      this.failNextUpload = null;
      throw err;
    }
    const e = this.get(id);
    e.bytes = bytes;
    e.meta = { ...e.meta, modifiedTime: this.tick() };
    return { ...e.meta };
  }

  async createFile(name: string, parentId: string, bytes: Uint8Array) {
    const id = `novo-${this.nextId++}`;
    this.calls.push(`create:${name}`);
    return { ...this.addPdf(id, name, parentId, bytes) };
  }
}
