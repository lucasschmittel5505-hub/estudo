/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// O site é publicado em https://<usuário>.github.io/estudo/
const base = process.env.BASE_PATH ?? '/estudo/';

const { version: pdfjsVersion } = JSON.parse(readFileSync('node_modules/pdfjs-dist/package.json', 'utf8')) as { version: string };

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

export default defineConfig({
  base,
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [
    react(),
    VitePWA({
      // A versão nova só entra quando o app decide (ver src/sync/appUpdate.ts): nunca no meio do uso.
      registerType: 'prompt',
      includeAssets: ['icons/acanto-180.png'],
      manifest: {
        name: 'Acanto',
        short_name: 'Acanto',
        description: 'Leitor e caderno de PDFs de estudo, ligado ao Google Drive.',
        lang: 'pt-BR',
        display: 'standalone',
        orientation: 'any',
        start_url: base,
        scope: base,
        background_color: '#fafbf9',
        theme_color: '#fafbf9',
        icons: [
          { src: 'icons/acanto-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/acanto-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/acanto-recorte-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Fontes padrão e decodificadores de imagem entram já na instalação: PDFs escaneados
        // precisam deles para abrir sem internet.
        globPatterns: ['**/*.{js,mjs,css,html,png,svg,woff2}', 'pdfjs/{standard_fonts,wasm,iccs}/*.{pfb,ttf,wasm,icc}'],
        // Só a demonstração usa estes (e o gerador de PDF que ela carrega).
        globIgnores: ['**/demo-*.js'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        clientsClaim: true,
        runtimeCaching: [
          {
            // Mapas de letras asiáticas: raros, guardados quando um PDF os usa.
            urlPattern: ({ url }) => url.pathname.includes('/pdfjs/cmaps/'),
            handler: 'CacheFirst',
            options: { cacheName: `pdfjs-${pdfjsVersion}` },
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'node',
    setupFiles: ['fake-indexeddb/auto'],
  },
});
