import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Catalog } from '../packages/catalog/src/index.js';
import { DB, ROOT } from '../apps/server/src/config.js';

const name = process.argv[2] ?? (await readdir(ROOT)).find((f) => f.toLowerCase().endsWith('.m3u'));
if (!name) throw new Error('Coloca un archivo M3U en la carpeta del proyecto.');
const catalog = new Catalog(DB);
try {
  console.log(JSON.stringify(await catalog.import(resolve(ROOT, name)), null, 2));
} finally {
  catalog.close();
}
