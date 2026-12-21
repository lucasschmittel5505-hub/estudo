// Copia os arquivos auxiliares do pdf.js (fontes, mapas de caracteres, decodificadores)
// para public/pdfjs, de onde o leitor os carrega sob demanda.
import { cpSync, mkdirSync } from 'node:fs';

const from = 'node_modules/pdfjs-dist';
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  mkdirSync(`public/pdfjs/${dir}`, { recursive: true });
  cpSync(`${from}/${dir}`, `public/pdfjs/${dir}`, { recursive: true });
}
