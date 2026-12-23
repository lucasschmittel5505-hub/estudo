/** ID público do cliente OAuth do Google (não é segredo). Vem do arquivo .env.production. */
export const GOOGLE_CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';

/**
 * Acesso ao Drive todo (decisão do usuário, uso pessoal em "modo de teste" do Google).
 * O próprio app restringe leitura e escrita às pastas escolhidas: ver repo/scopeGuard.ts.
 */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';

/** Prefixo do campo /NM das anotações criadas pelo app, para reconhecê-las depois. */
export const APP_ANNOTATION_PREFIX = 'estudo:';

/** Quanto tempo depois de uma mudança ela é gravada no aparelho, em milissegundos. */
export const AUTOSAVE_MS = 300;

/** Espaço para os PDFs que não estão marcados para ficar; passando disso, saem os menos usados. */
export const OFFLINE_LIMIT_BYTES = 1.5 * 1024 ** 3;

/** Endereço base dos arquivos auxiliares do pdf.js. */
export const PDFJS_ASSETS = `${import.meta.env.BASE_URL}pdfjs/`;
