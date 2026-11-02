import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { buildViewer } from '../../scripts/build-viewer.mjs';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [
    {
      name: 'local-viewer-hls',
      closeBundle: buildViewer,
    },
  ],
  build: { outDir: '../../dist/web', emptyOutDir: true },
  server: { host: '127.0.0.1' },
});
