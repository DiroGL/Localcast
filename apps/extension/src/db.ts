export const DB_NAME = 'localcast-extension-v1';
let opening: Promise<IDBDatabase> | undefined;
export function database(): Promise<IDBDatabase> {
  return (opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      for (const name of ['entries', 'cards']) {
        const store = db.objectStoreNames.contains(name)
          ? request.transaction!.objectStore(name)
          : db.createObjectStore(name, { keyPath: ['generation', 'id'] });
        if (!store.indexNames.contains('generation')) store.createIndex('generation', 'generation');
        for (const index of ['sortName', 'order', 'yearSort'])
          if (!store.indexNames.contains(index))
            store.createIndex(index, ['generation', index, 'id']);
        if (!store.indexNames.contains('category'))
          store.createIndex('category', ['generation', 'category']);
      }
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(new Error('No se pudo abrir el almacenamiento local.'));
    request.onblocked = () =>
      reject(new Error('Cierra otras pestañas de Localcast para actualizar sus datos.'));
  }));
}
export async function lookup<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const r = db.transaction(store).objectStore(store).get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
export function done(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () =>
      reject(
        new Error(
          tx.error?.name === 'QuotaExceededError'
            ? 'No queda espacio para guardar el catálogo.'
            : 'No se pudieron guardar los datos.',
        ),
      );
  });
}
export async function read<T>(key: string): Promise<T | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const r = db.transaction('meta').objectStore('meta').get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
export async function write(key: string, value: unknown) {
  const db = await database(),
    tx = db.transaction('meta', 'readwrite'),
    completion = done(tx);
  tx.objectStore('meta').put(value, key);
  await completion;
}
export async function batch(store: string, values: unknown[]) {
  const db = await database(),
    tx = db.transaction(store, 'readwrite'),
    completion = done(tx);
  for (const value of values) tx.objectStore(store).put(value);
  await completion;
}
export async function eraseGeneration(generation: string) {
  const db = await database(),
    tx = db.transaction(['entries', 'cards'], 'readwrite'),
    completion = done(tx);
  for (const name of ['entries', 'cards']) {
    const cursor = tx
      .objectStore(name)
      .index('generation')
      .openCursor(IDBKeyRange.only(generation));
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (c) {
        c.delete();
        c.continue();
      }
    };
  }
  await completion;
}
// Run under the import lock: a tab closed mid-import can leave uncommitted batches.
export async function cleanupOrphans(keep: Set<string>) {
  const db = await database(),
    generations = new Set<string>();
  for (const name of ['entries', 'cards']) {
    await new Promise<void>((resolve, reject) => {
      const request = db
        .transaction(name)
        .objectStore(name)
        .index('generation')
        .openKeyCursor(undefined, 'nextunique');
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          generations.add(String(cursor.key));
          cursor.continue();
        } else resolve();
      };
      request.onerror = () => reject(request.error);
    });
  }
  for (const generation of generations)
    if (!keep.has(generation)) await eraseGeneration(generation);
}
export async function scan<T>(
  name: string,
  generation: string,
  visit: (value: T) => void,
  index = 'sortName',
  direction: IDBCursorDirection = 'next',
  signal?: AbortSignal,
) {
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(name),
      store = tx.objectStore(name);
    const cursor =
      index === 'generation'
        ? store.index(index).openCursor(IDBKeyRange.only(generation), direction)
        : index === 'category'
          ? store.index(index).openCursor(IDBKeyRange.only([generation, 'tv']), direction)
          : store
              .index(index)
              .openCursor(IDBKeyRange.bound([generation], [generation, []]), direction);
    tx.onabort = () => reject(signal?.reason ?? tx.error);
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => resolve();
    cursor.onsuccess = () => {
      if (signal?.aborted) {
        tx.abort();
        return;
      }
      const c = cursor.result;
      if (c) {
        try {
          visit(c.value);
          c.continue();
        } catch (error) {
          reject(error);
          tx.abort();
        }
      }
    };
  });
}
