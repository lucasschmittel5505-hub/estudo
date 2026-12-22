// Copia os arquivos auxiliares do pdf.js (fontes, mapas de caracteres, decodificadores)
// para public/pdfjs. Ficam de fora o quickjs (formulários com programas) e os
// decodificadores reservas sem wasm, que o app não usa.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { basename } from 'node:path';

const from = 'node_modules/pdfjs-dist';
const skip = /quickjs|_nowasm_fallback/i;
rmSync('public/pdfjs', { recursive: true, force: true });
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  mkdirSync(`public/pdfjs/${dir}`, { recursive: true });
  cpSync(`${from}/${dir}`, `public/pdfjs/${dir}`, { recursive: true, filter: (src) => !skip.test(basename(src)) });
}
