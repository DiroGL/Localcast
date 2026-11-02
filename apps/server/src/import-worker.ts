import { parentPort, workerData } from 'node:worker_threads';
import { Catalog } from '../../../packages/catalog/src/index.js';

const catalog = new Catalog(workerData.db);
try {
  parentPort?.postMessage({ ok: true, stats: await catalog.import(workerData.playlist) });
} catch (error) {
  parentPort?.postMessage({
    ok: false,
    error: error instanceof Error ? error.message : 'No se pudo importar la lista.',
  });
} finally {
  catalog.close();
}
