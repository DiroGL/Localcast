import { readFile, writeFile } from 'node:fs/promises';
// Extract the trusted package's inline worker at build time. Chrome MV3 rejects
// blob workers; the exact same code is shipped as a local script instead.
export async function buildAc3Worker() {
  const source = await readFile(
    'node_modules/@mediabunny/ac3/dist/bundles/mediabunny-ac3.mjs',
    'utf8',
  );
  const marker = 'return inlineWorker(`',
    start = source.indexOf(marker) + marker.length - 1;
  if (start < marker.length) throw new Error('No se reconoce el worker del paquete AC3.');
  let end = start + 1;
  for (; end < source.length; end++) {
    if (source[end] === '\\') {
      end++;
      continue;
    }
    if (source[end] === '`') break;
  }
  if (end === source.length) throw new Error('Worker AC3 incompleto.');
  const worker = Function('return ' + source.slice(start, end + 1))();
  if (typeof worker !== 'string' || !worker.includes('WebAssembly'))
    throw new Error('Worker AC3 no válido.');
  await writeFile('dist/extension/media/ac3.worker.js', worker);
}
