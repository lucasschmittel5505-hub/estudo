/**
 * Acesso ao Google Drive.
 *
 * Regra fixa do projeto: esta interface NÃO tem operação de apagar nem de mover. O app só
 * lê, atualiza o conteúdo de PDFs, cria arquivos e pastas e muda o nome e a cor deles.
 */
import { AuthError } from '../auth/googleAuth';

export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const PDF_MIME = 'application/pdf';
export const APP_PROPERTY = { createdBy: 'estudo' } as const;

export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  parents?: string[];
  size?: string;
  thumbnailLink?: string;
  /** Anotações do próprio app no arquivo; ninguém mais as vê. */
  appProperties?: Record<string, string>;
  /** Está na lixeira do Drive. */
  trashed?: boolean;
  /** Versão do conteúdo (só muda quando os bytes mudam). */
  headRevisionId?: string;
};

export interface DriveClient {
  /** Pastas e PDFs dentro de uma pasta (sem a lixeira). */
  listChildren(folderId: string, options?: { foldersOnly?: boolean }): Promise<DriveFile[]>;
  getFile(fileId: string): Promise<DriveFile>;
  download(fileId: string): Promise<Uint8Array>;
  /** Substitui o conteúdo de um PDF existente. O Drive guarda a versão anterior. */
  updateContent(fileId: string, bytes: Uint8Array): Promise<DriveFile>;
  /**
   * Cria um PDF novo, marcado como criado pelo app. notes: anotações do app sobre ele (appProperties).
   * id: um dos reservados; se já houver um arquivo com ele, o Drive responde 409 e não muda nada.
   */
  createFile(name: string, parentId: string, bytes: Uint8Array, notes?: Record<string, string>, id?: string): Promise<DriveFile>;
  /** Reserva ids para arquivos que ainda vão ser criados: assim eles já nascem no aparelho com o id definitivo. */
  reserveIds(count: number): Promise<string[]>;
  createFolder(name: string, parentId: string): Promise<DriveFile>;
  /** Muda só o nome ou a cor da pasta (o Drive usa a cor mais próxima da paleta dele). */
  updateLabel(fileId: string, label: { name?: string; folderColorRgb?: string }): Promise<DriveFile>;
  /** Ids das versões guardadas pelo Drive, da mais antiga à mais nova. */
  listRevisions(fileId: string): Promise<string[]>;
  downloadRevision(fileId: string, revisionId: string): Promise<Uint8Array>;
}

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FIELDS = 'id,name,mimeType,modifiedTime,parents,size,thumbnailLink,trashed,headRevisionId,appProperties';

/** Sem resposta neste tempo, desiste (e tenta de novo depois): consultas e transferências de PDF. */
const QUERY_TIMEOUT_MS = 20_000;
const TRANSFER_TIMEOUT_MS = 10 * 60_000;

export class DriveHttpError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Motivo informado pelo Google ("userRateLimitExceeded", "storageQuotaExceeded"...). */
    public reason = '',
  ) {
    super(message);
    this.name = 'DriveHttpError';
  }
}

export class HttpDriveClient implements DriveClient {
  constructor(
    private getToken: () => string | null,
    /** O Google recusou o token (vencido antes da hora ou acesso retirado). */
    private onUnauthorized: (token: string) => void = () => undefined,
  ) {}

  private async request(url: string, init: RequestInit = {}, timeoutMs = QUERY_TIMEOUT_MS): Promise<Response> {
    const token = this.getToken();
    if (!token) throw new AuthError();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    const res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
    if (res.status === 401) {
      this.onUnauthorized(token);
      throw new AuthError();
    }
    if (!res.ok) {
      let detail = res.statusText;
      let reason = '';
      try {
        const { error } = (await res.json()) as { error?: { message?: string; errors?: { reason?: string }[] } };
        detail = error?.message ?? detail;
        reason = error?.errors?.[0]?.reason ?? '';
      } catch {
        /* resposta sem JSON */
      }
      throw new DriveHttpError(res.status, `Drive: ${detail} (${res.status})`, reason);
    }
    return res;
  }

  async listChildren(folderId: string, options: { foldersOnly?: boolean } = {}): Promise<DriveFile[]> {
    const types = options.foldersOnly
      ? `mimeType='${FOLDER_MIME}'`
      : `(mimeType='${FOLDER_MIME}' or mimeType='${PDF_MIME}')`;
    const q = `'${folderId.replace(/'/g, "\\'")}' in parents and trashed=false and ${types}`;
    const files: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q,
        fields: `nextPageToken,files(${FIELDS})`,
        pageSize: '1000',
        orderBy: 'folder,name_natural',
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
      });
      if (pageToken) params.set('pageToken', pageToken);
      const res = await this.request(`${API}/files?${params}`);
      const body = (await res.json()) as { files: DriveFile[]; nextPageToken?: string };
      files.push(...body.files);
      pageToken = body.nextPageToken;
    } while (pageToken);
    return files;
  }

  async getFile(fileId: string): Promise<DriveFile> {
    const params = new URLSearchParams({ fields: FIELDS, supportsAllDrives: 'true' });
    const res = await this.request(`${API}/files/${encodeURIComponent(fileId)}?${params}`);
    return (await res.json()) as DriveFile;
  }

  async download(fileId: string): Promise<Uint8Array> {
    const params = new URLSearchParams({ alt: 'media', supportsAllDrives: 'true' });
    const res = await this.request(`${API}/files/${encodeURIComponent(fileId)}?${params}`, {}, TRANSFER_TIMEOUT_MS);
    return new Uint8Array(await res.arrayBuffer());
  }

  async updateContent(fileId: string, bytes: Uint8Array): Promise<DriveFile> {
    const params = new URLSearchParams({ uploadType: 'media', fields: FIELDS, supportsAllDrives: 'true' });
    const init = { method: 'PATCH', headers: { 'Content-Type': PDF_MIME }, body: bytes as BodyInit };
    const res = await this.request(`${UPLOAD}/files/${encodeURIComponent(fileId)}?${params}`, init, TRANSFER_TIMEOUT_MS);
    return (await res.json()) as DriveFile;
  }

  async createFile(name: string, parentId: string, bytes: Uint8Array, notes?: Record<string, string>, id?: string): Promise<DriveFile> {
    const metadata = { id, name, parents: [parentId], mimeType: PDF_MIME, appProperties: { ...APP_PROPERTY, ...notes } };
    const boundary = `estudo-${crypto.randomUUID()}`;
    const body = new Blob(
      [
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
        `--${boundary}\r\nContent-Type: ${PDF_MIME}\r\n\r\n`,
        bytes as BlobPart,
        `\r\n--${boundary}--`,
      ],
      { type: `multipart/related; boundary=${boundary}` },
    );
    const params = new URLSearchParams({ uploadType: 'multipart', fields: FIELDS, supportsAllDrives: 'true' });
    const res = await this.request(`${UPLOAD}/files?${params}`, { method: 'POST', body }, TRANSFER_TIMEOUT_MS);
    return (await res.json()) as DriveFile;
  }

  async reserveIds(count: number): Promise<string[]> {
    const params = new URLSearchParams({ count: String(count), space: 'drive', type: 'files', fields: 'ids' });
    const res = await this.request(`${API}/files/generateIds?${params}`);
    return ((await res.json()) as { ids: string[] }).ids;
  }

  createFolder(name: string, parentId: string): Promise<DriveFile> {
    return this.sendJson('POST', '/files', { name, parents: [parentId], mimeType: FOLDER_MIME, appProperties: APP_PROPERTY });
  }

  updateLabel(fileId: string, { name, folderColorRgb }: { name?: string; folderColorRgb?: string }): Promise<DriveFile> {
    return this.sendJson('PATCH', `/files/${encodeURIComponent(fileId)}`, { name, folderColorRgb });
  }

  private async sendJson(method: string, path: string, body: object): Promise<DriveFile> {
    const params = new URLSearchParams({ fields: FIELDS, supportsAllDrives: 'true' });
    const res = await this.request(`${API}${path}?${params}`, { method, headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body) });
    return (await res.json()) as DriveFile;
  }

  async listRevisions(fileId: string): Promise<string[]> {
    const ids: string[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({ fields: 'nextPageToken,revisions(id)', pageSize: '1000' });
      if (pageToken) params.set('pageToken', pageToken);
      const res = await this.request(`${API}/files/${encodeURIComponent(fileId)}/revisions?${params}`);
      const body = (await res.json()) as { revisions?: { id: string }[]; nextPageToken?: string };
      ids.push(...(body.revisions ?? []).map((r) => r.id));
      pageToken = body.nextPageToken;
    } while (pageToken);
    return ids;
  }

  async downloadRevision(fileId: string, revisionId: string): Promise<Uint8Array> {
    const url = `${API}/files/${encodeURIComponent(fileId)}/revisions/${encodeURIComponent(revisionId)}?alt=media`;
    return new Uint8Array(await (await this.request(url, {}, TRANSFER_TIMEOUT_MS)).arrayBuffer());
  }

  /** E-mail da conta ligada, para renovar o acesso sem perguntar qual é. */
  async accountEmail(): Promise<string | null> {
    const res = await this.request(`${API}/about?fields=user(emailAddress)`);
    return ((await res.json()) as { user?: { emailAddress?: string } }).user?.emailAddress ?? null;
  }
}
