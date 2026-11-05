import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { patchAvcHeight } from '../../scripts/patch-mediabunny-avc.mjs';
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  plugins: [
    {
      name: 'localcast-avc-interlaced-height',
      enforce: 'pre',
      transform(code, id) {
        if (id.replaceAll('\\', '/').endsWith('/mediabunny/dist/modules/src/codec-data.js'))
          return { code: patchAvcHeight(code), map: null };
      },
    },
  ],
  optimizeDeps: { exclude: ['mediabunny'] },
  build: { outDir: '../../dist/extension', emptyOutDir: true, target: 'chrome120' },
  worker: { format: 'es' },
});
