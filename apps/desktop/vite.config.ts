import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { noticesPlugin } from './scripts/notices.mjs';

export default defineConfig({
  root: 'src/renderer',
  base: './',
  // noticesPlugin: third-party notices and the license gate (scripts/notices.mjs).
  plugins: [react(), noticesPlugin()],
  resolve: {
    alias: {
      // Mermaid's optional ELK layout (EPL-2.0 OR GPL-3.0) stays out of the bundle (Fase 2.2a).
      'elkjs/lib/elk.bundled.js': fileURLToPath(
        new URL('./src/renderer/vendor/elk-absent.ts', import.meta.url),
      ),
    },
  },
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
    target: 'chrome140',
    chunkSizeWarningLimit: 8000,
    sourcemap: false,
  },
  worker: { format: 'es' },
});
