/**
 * Acesso ao Google Drive.
 *
 * Regra fixa do projeto: esta interface NÃO tem operação de apagar. O app só lê,
 * atualiza o conteúdo de PDFs já existentes e cria arquivos novos (cópias de conflito).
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
};

export interface DriveClient {
  /** Pastas e PDFs dentro de uma pasta (sem a lixeira). */
  listChildren(folderId: string, options?: { foldersOnly?: boolean }): Promise<DriveFile[]>;
  getFile(fileId: string): Promise<DriveFile>;
  download(fileId: string): Promise<Uint8Array>;
  /** Substitui o conteúdo de um PDF existente. O Drive guarda a versão anterior. */
  updateContent(fileId: string, bytes: Uint8Array): Promise<DriveFile>;
  /** Cria um PDF novo, marcado como criado pelo app. */
  createFile(name: string, parentId: string, bytes: Uint8Array): Promise<DriveFile>;
}

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FIELDS = 'id,name,mimeType,modifiedTime,parents,size,thumbnailLink';

export class DriveHttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'DriveHttpError';
  }
}

export class HttpDriveClient implements DriveClient {
  constructor(private getToken: () => string | null) {}

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    const token = this.getToken();
    if (!token) throw new AuthError();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    const res = await fetch(url, { ...init, headers });
    if (res.status === 401) throw new AuthError();
    if (!res.ok) {
      let detail = res.statusText;
      try {
        detail = ((await res.json()) as { error?: { message?: string } }).error?.message ?? detail;
      } catch {
        /* resposta sem JSON */
      }
      throw new DriveHttpError(res.status, `Drive: ${detail} (${res.status})`);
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
    const res = await this.request(`${API}/files/${encodeURIComponent(fileId)}?${params}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async updateContent(fileId: string, bytes: Uint8Array): Promise<DriveFile> {
    const params = new URLSearchParams({ uploadType: 'media', fields: FIELDS, supportsAllDrives: 'true' });
    const res = await this.request(`${UPLOAD}/files/${encodeURIComponent(fileId)}?${params}`, {
      method: 'PATCH',
      headers: { 'Content-Type': PDF_MIME },
      body: new Blob([bytes as BlobPart], { type: PDF_MIME }),
    });
    return (await res.json()) as DriveFile;
  }

  async createFile(name: string, parentId: string, bytes: Uint8Array): Promise<DriveFile> {
    const metadata = { name, parents: [parentId], mimeType: PDF_MIME, appProperties: APP_PROPERTY };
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
    const res = await this.request(`${UPLOAD}/files?${params}`, { method: 'POST', body });
    return (await res.json()) as DriveFile;
  }
}
