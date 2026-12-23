/**
 * O que as telas enxergam da sincronização e do uso sem internet.
 * As telas só leem estes estados; quem decide quando enviar e baixar é o src/sync.
 */

/** Estado geral, igual para o app inteiro. O objeto só muda quando algo muda. */
export type SyncState = {
  /** O navegador diz que há internet (é só uma pista). */
  online: boolean;
  /** Há acesso válido ao Google agora. Sem ele, tudo continua funcionando no aparelho. */
  connected: boolean;
  /** Está enviando ou baixando algo agora. */
  busy: boolean;
  /** PDFs com anotações esperando para ir ao Drive. */
  pendingCount: number;
  lastSyncAt: number | null;
  /** Último erro que o usuário precisa conhecer, em linguagem simples. */
  problem: string | null;
};

export interface SyncStatus {
  subscribe(fn: () => void): () => void;
  getState(): SyncState;
  /** Envia o que falta e atualiza o que mudou. Nunca lança erro. */
  syncNow(): Promise<void>;
  /** Leva à tela de entrada do Google (salva tudo antes). */
  connect(): Promise<void>;
}

export type OfflineFileState = 'none' | 'queued' | 'downloading' | 'ready';

/** O que há numa pasta marcada, contando as subpastas. */
export type FolderProgress = {
  total: number;
  /** Quantos já estão no aparelho. */
  ready: number;
  bytes: number;
  /** false = falta ver o que há em alguma pasta. */
  known: boolean;
};

export type OfflineSnapshot = {
  /** Estado de cada PDF conhecido. Ausente = 'none'. */
  files: Record<string, OfflineFileState>;
  /** Andamento das pastas marcadas e de tudo o que há dentro delas. */
  folders: Record<string, FolderProgress>;
  /** PDFs e pastas marcados pelo usuário para ficar sempre no aparelho. */
  pinnedFiles: ReadonlySet<string>;
  pinnedFolders: ReadonlySet<string>;
  /** Espaço usado pelos PDFs guardados, em bytes. */
  bytes: number;
};

export interface OfflineLibrary {
  subscribe(fn: () => void): () => void;
  getSnapshot(): OfflineSnapshot;
  /** Baixa (ou agenda) e mantém no aparelho. */
  pinFile(file: { id: string; name: string }): Promise<void>;
  unpinFile(id: string): Promise<void>;
  /** Vale para a pasta e as subpastas, inclusive PDFs que chegarem depois. */
  pinFolder(folder: { id: string; name: string }): Promise<void>;
  unpinFolder(id: string): Promise<void>;
  /** Apaga do aparelho as cópias não marcadas e sem envio pendente. Nunca mexe no Drive. */
  clearUnpinned(): Promise<void>;
}
