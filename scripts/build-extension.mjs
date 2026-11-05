import { build } from 'vite';
import { cp, mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildAc3Worker } from './build-ac3-worker.mjs';
import { patchAvcHeight } from './patch-mediabunny-avc.mjs';
await build({ configFile: resolve('apps/extension/vite.config.ts') });
await mkdir('dist/extension/media', { recursive: true });
await buildAc3Worker();
await copyFile('apps/extension/manifest.json', 'dist/extension/manifest.json');
await copyFile('apps/web/src/assets/localcast-logo.png', 'dist/extension/icon.png');
// All executable code ships locally; nothing is fetched from a CDN at runtime.
await cp('node_modules/@ffmpeg/core/dist/esm', 'dist/extension/media', { recursive: true });
await cp('node_modules/@ffmpeg/ffmpeg/dist/esm', 'dist/extension/media/ffmpeg', {
  recursive: true,
});
await copyFile('node_modules/hls.js/dist/hls.worker.js', 'dist/extension/media/hls.worker.js');
await copyFile('apps/extension/THIRD_PARTY_NOTICES.md', 'dist/extension/THIRD_PARTY_NOTICES.md');
await copyFile('docs/EXTENSION_CHROME.md', 'dist/extension/LEEME.md');
await mkdir('dist/extension/licenses', { recursive: true });
// Ship the complete modified MPL-covered file and its reproducible patch.
await writeFile(
  'dist/extension/licenses/mediabunny-codec-data.js',
  patchAvcHeight(await readFile('node_modules/mediabunny/dist/modules/src/codec-data.js', 'utf8')),
);
await copyFile(
  'scripts/patch-mediabunny-avc.mjs',
  'dist/extension/licenses/localcast-avc-patch.mjs',
);
for (const name of [
  'react',
  'react-dom',
  'lucide-react',
  'hls.js',
  'mpegts.js',
  'flag-icons',
  'mediabunny',
]) {
  await copyFile(`node_modules/${name}/LICENSE`, `dist/extension/licenses/${name}.txt`);
}
await copyFile(
  'node_modules/@mediabunny/ac3/LICENSE',
  'dist/extension/licenses/mediabunny-ac3.txt',
);
await cp('node_modules/@mediabunny/ac3/licenses', 'dist/extension/licenses/ac3', {
  recursive: true,
});
await cp('node_modules/@mediabunny/ac3/src', 'dist/extension/licenses/ac3-source', {
  recursive: true,
});
await copyFile(
  'apps/extension/src/ac3-decoder.ts',
  'dist/extension/licenses/ac3-source/localcast-ac3-decoder.ts',
);
console.log('Extensión preparada en dist/extension. Cárgala desde chrome://extensions.');
