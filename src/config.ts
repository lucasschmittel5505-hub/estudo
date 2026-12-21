/** ID público do cliente OAuth do Google (não é segredo). Vem do arquivo .env.production. */
export const GOOGLE_CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';

/**
 * Acesso ao Drive todo (decisão do usuário, uso pessoal em "modo de teste" do Google).
 * O próprio app restringe leitura e escrita às pastas escolhidas: ver repo/scopeGuard.ts.
 */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';

/** Prefixo do campo /NM das anotações criadas pelo app, para reconhecê-las depois. */
export const APP_ANNOTATION_PREFIX = 'estudo:';

/** Intervalo do salvamento automático no iPad, em milissegundos. */
export const AUTOSAVE_MS = 3000;

/**
 * Envio automático ao Drive: quanto tempo depois de parar de anotar. O PDF inteiro
 * sobe a cada envio, então não dá para ser a cada traço (pesaria na internet).
 */
export const UPLOAD_IDLE_MS = 8000;

/** Quantos PDFs abertos recentemente ficam guardados no iPad para reabrir rápido. */
export const RECENT_CACHE_LIMIT = 5;

/** Endereço base dos arquivos auxiliares do pdf.js. */
export const PDFJS_ASSETS = `${import.meta.env.BASE_URL}pdfjs/`;
