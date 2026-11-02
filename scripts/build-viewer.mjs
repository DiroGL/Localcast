import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));

// Can run independently so a TV-only update leaves the running server and React assets intact.
export async function buildViewer() {
  const target = resolve(root, 'dist/web/viewer');
  const assets = resolve(root, 'dist/web/assets');
  const source = resolve(root, 'apps/web/public/viewer');
  await Promise.all([mkdir(target, { recursive: true }), mkdir(assets, { recursive: true })]);
  const logo = await readFile(resolve(root, 'apps/web/src/assets/localcast-logo.png'));
  const logoName = `brand-localcast-${createHash('sha256').update(logo).digest('hex').slice(0, 12)}.png`;
  const logoUrl = `/assets/${logoName}`;
  await writeFile(resolve(assets, logoName), logo);
  const worker = await build({
    stdin: {
      contents: "import 'core-js/stable'; import 'hls.js/dist/hls.worker.js';",
      resolveDir: root,
    },
    bundle: true,
    target: 'es5',
    format: 'iife',
    minify: true,
    legalComments: 'inline',
    write: false,
  });
  const workerBytes = worker.outputFiles[0].contents;
  const digest = createHash('sha256').update(workerBytes).digest('hex').slice(0, 12);
  const workerName = `tv-worker-${digest}.js`;
  await writeFile(resolve(assets, workerName), workerBytes);
  await build({
    stdin: {
      contents: `import 'core-js/stable'; import Hls from 'hls.js/dist/hls.js'; window.Hls = Hls; window.LocalcastHlsWorker = ${JSON.stringify(`/assets/${workerName}`)};`,
      resolveDir: root,
    },
    bundle: true,
    target: 'es5',
    format: 'iife',
    minify: true,
    outfile: resolve(target, 'hls.legacy.min.js'),
  });
  const controller = ts.transpileModule(await readFile(resolve(source, 'viewer.js'), 'utf8'), {
    fileName: 'viewer.js',
    compilerOptions: { target: ts.ScriptTarget.ES5, module: ts.ModuleKind.None },
  });
  await Promise.all([
    writeFile(resolve(target, 'viewer.js'), controller.outputText),
    copyFile(resolve(source, 'viewer.css'), resolve(target, 'viewer.css')),
    readFile(resolve(source, 'index.html'), 'utf8').then((html) =>
      writeFile(resolve(target, 'index.html'), html.replaceAll('__LOCALCAST_LOGO__', logoUrl)),
    ),
    readFile(resolve(root, 'apps/web/public/uninstall-cleanup.html'), 'utf8').then((html) =>
      writeFile(
        resolve(root, 'dist/web/uninstall-cleanup.html'),
        html.replaceAll('__LOCALCAST_LOGO__', logoUrl),
      ),
    ),
    copyFile(resolve(root, 'node_modules/hls.js/dist/hls.min.js'), resolve(target, 'hls.min.js')),
  ]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await buildViewer();
