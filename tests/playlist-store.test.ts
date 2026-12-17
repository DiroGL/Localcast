import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { createServer, type RequestListener } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import {
  PlaylistStore,
  MAX_PLAYLIST_BYTES,
  MAX_PLAYLIST_URL_LENGTH,
} from '../apps/server/src/playlist-store.js';

const content =
  '#EXTM3U\n#EXTINF:-1 group-title="Películas",Película de prueba\nhttps://example.invalid/movie/test.mp4\n';
async function* chunks(text: string) {
  const data = Buffer.from(text);
  // Split inside UTF-8 characters as well as lines, as can happen during a real upload.
  for (let i = 0; i < data.length; i += 7) yield data.subarray(i, i + 7);
}
async function fixture() {
  const runtime = resolve('runtime');
  const folder = await mkdtemp(resolve(runtime, 'test-playlists-'));
  const original = resolve(folder, 'original');
  const uploaded = resolve(folder, 'saved');
  await mkdir(original);
  return {
    original,
    uploaded,
    store: new PlaylistStore(original, uploaded),
    async close() {
      if (!folder.startsWith(runtime + sep)) throw new Error('Unsafe test path');
      await rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    },
  };
}

test('upload keeps an independent persistent copy and preserves original playlists', async () => {
  const f = await fixture();
  try {
    await writeFile(resolve(f.original, 'original.m3u'), content);
    const name = await f.store.upload(chunks(content), 'original.m3u');
    assert.notEqual(name, 'original.m3u');
    assert.equal(await readFile(resolve(f.original, 'original.m3u'), 'utf8'), content);
    assert.equal(await readFile(f.store.path(name), 'utf8'), content);
    const reopened = new PlaylistStore(f.original, f.uploaded);
    assert.deepEqual(await reopened.list(), await f.store.list());
    assert.equal(reopened.path('original.m3u'), resolve(f.original, 'original.m3u'));
    assert.equal(reopened.path(name), resolve(f.uploaded, name));
    assert.equal(await reopened.refresh(name), name);
    assert.equal(await reopened.refresh('original.m3u'), 'original.m3u');
    assert.equal(await reopened.source(name), null);
    assert.equal(await reopened.source('original.m3u'), null);
    assert.equal(await readFile(reopened.path(name), 'utf8'), content);
    assert.equal(await readFile(reopened.path('original.m3u'), 'utf8'), content);
    for (const invalid of ['../secret.m3u', '..\\secret.m3u', 'C:secret.m3u', 'file.txt'])
      assert.throws(() => f.store.path(invalid));
  } finally {
    await f.close();
  }
});

test('invalid, empty and interrupted uploads leave no saved or temporary files', async () => {
  const f = await fixture();
  try {
    await assert.rejects(f.store.upload(chunks(content), '../escape.m3u'));
    await assert.rejects(f.store.upload(chunks(content), 'file.txt'));
    await assert.rejects(f.store.upload(chunks(''), 'empty.m3u'));
    await assert.rejects(
      f.store.upload(chunks('#EXTM3U\n#EXTINF:-1,Local\nfile:///secret\n'), 'bad.m3u'),
    );
    async function* broken() {
      yield Buffer.from(content);
      throw new Error('Disconnected');
    }
    await assert.rejects(f.store.upload(broken(), 'broken.m3u'), /Disconnected/);
    assert.deepEqual(await f.store.list(), []);
    assert.deepEqual(await readdir(f.uploaded), []);
  } finally {
    await f.close();
  }
});

test('the upload size limit is enforced while streaming and cleans partial data', async () => {
  const f = await fixture();
  try {
    async function* oversized() {
      // A view with a declared size exercises the boundary without allocating 512 MB.
      yield { byteLength: MAX_PLAYLIST_BYTES + 1 } as Uint8Array;
    }
    await assert.rejects(f.store.upload(oversized(), 'huge.m3u'), /512 MB/);
    assert.deepEqual(await f.store.list(), []);
    assert.deepEqual(await readdir(f.uploaded), []);
  } finally {
    await f.close();
  }
});

async function remote(handler: RequestListener) {
  const server = createServer({ maxHeaderSize: 128 * 1024 }, handler);
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test port');
  return {
    url: `http://127.0.0.1:${address.port}`,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((ready, reject) => server.close((e) => (e ? reject(e) : ready())));
    },
  };
}

test('downloads long endpoint URLs through redirects and persists the source beside the validated M3U', async () => {
  const f = await fixture();
  const query =
    '/get.php?username=private-user&password=private-password&token=' + 'a'.repeat(24000);
  const requests: string[] = [];
  const server = await remote((req, res) => {
    requests.push(req.url!);
    if (req.url === query) {
      res.writeHead(302, { Location: '/download' });
      res.end();
    } else {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      const bytes = Buffer.from(content);
      for (let i = 0; i < bytes.length; i += 7) res.write(bytes.subarray(i, i + 7));
      res.end();
    }
  });
  try {
    const name = await f.store.download(`  ${server.url}${query}  `);
    assert.deepEqual(requests, [query, '/download']);
    assert.match(name, /^Lista-enlace-[a-f0-9]+\.m3u$/);
    assert.equal(await readFile(f.store.path(name), 'utf8'), content);
    assert.deepEqual(await readdir(f.uploaded), [name, name + '.source.json']);
    assert.deepEqual(JSON.parse(await readFile(f.store.path(name) + '.source.json', 'utf8')), {
      url: server.url + query,
    });
    assert.deepEqual(await new PlaylistStore(f.original, f.uploaded).list(), [name]);
  } finally {
    await server.close();
    await f.close();
  }
});

test('refresh survives reopening, fetches the original link again and atomically updates the same file', async () => {
  const f = await fixture();
  let version = 1;
  let invalid = false;
  const requests: string[] = [];
  const updated = content.replace('Película de prueba', 'Película actualizada');
  const server = await remote((req, res) => {
    requests.push(req.url!);
    if (req.url === '/source?password=private-password') {
      res.writeHead(302, { Location: '/version-' + version });
      res.end();
    } else res.end(invalid ? '<html>No autorizado</html>' : version === 1 ? content : updated);
  });
  try {
    const link = server.url + '/source?password=private-password';
    const filename = await f.store.download(link);
    const metadata = await readFile(f.store.path(filename) + '.source.json', 'utf8');
    const reopened = new PlaylistStore(f.original, f.uploaded);
    assert.equal(await reopened.source(filename), link);
    const cancellation = new AbortController();
    cancellation.abort();
    await assert.rejects(reopened.refresh(filename, cancellation.signal), /cancelado/);
    assert.equal(await readFile(reopened.path(filename), 'utf8'), content);
    version = 2;
    assert.equal(await reopened.refresh(filename), filename);
    assert.equal(await readFile(reopened.path(filename), 'utf8'), updated);
    assert.deepEqual(requests, [
      '/source?password=private-password',
      '/version-1',
      '/source?password=private-password',
      '/version-2',
    ]);
    invalid = true;
    await assert.rejects(reopened.refresh(filename), /Se conserva el catálogo anterior/);
    assert.equal(await readFile(reopened.path(filename), 'utf8'), updated);
    assert.equal(await readFile(reopened.path(filename) + '.source.json', 'utf8'), metadata);
    assert.deepEqual(await readdir(f.uploaded), [filename, filename + '.source.json']);
    assert.deepEqual(await reopened.list(), [filename]);
    await assert.rejects(reopened.refresh('../escape.m3u'));
    await writeFile(reopened.path(filename) + '.source.json', '{"url":"private-password');
    await assert.rejects(reopened.refresh(filename), (error: Error) => {
      assert.match(error.message, /No se pudo leer el enlace guardado/);
      assert.ok(!error.message.includes('private-password'));
      return true;
    });
    assert.equal(await readFile(reopened.path(filename), 'utf8'), updated);
  } finally {
    await server.close();
    await f.close();
  }
});

test('failed HTTP, HTML, oversized and redirected downloads preserve saved lists and remove partials', async () => {
  const f = await fixture();
  const server = await remote((req, res) => {
    if (req.url?.startsWith('/missing')) {
      res.writeHead(403);
      res.end('private-password');
    } else if (req.url === '/large') {
      res.writeHead(200, { 'Content-Length': MAX_PLAYLIST_BYTES + 1 });
      res.end();
    } else if (req.url === '/loop') {
      res.writeHead(302, { Location: '/loop' });
      res.end();
    } else if (req.url === '/unsafe') {
      res.writeHead(302, { Location: 'file:///private-password' });
      res.end();
    } else if (req.url === '/broken') {
      res.writeHead(200, { 'Content-Length': Buffer.byteLength(content) + 100 });
      res.write(content);
      res.end();
    } else res.end('<html>Inicia sesión para descargar la lista.</html>');
  });
  try {
    const saved = await f.store.upload(chunks(content), 'original.m3u');
    for (const [path, message] of [
      ['/missing?password=private-password', /HTTP 403/],
      ['/html', /Se conserva el catálogo anterior/],
      ['/large', /512 MB/],
      ['/loop', /demasiadas redirecciones/],
      ['/unsafe', /http:\/\//],
      ['/broken', /No se pudo descargar/],
    ] as const) {
      await assert.rejects(f.store.download(server.url + path), (error: Error) => {
        assert.match(error.message, message);
        assert.ok(!error.message.includes('private-password'));
        return true;
      });
      assert.deepEqual(await readdir(f.uploaded), [saved]);
      assert.equal(await readFile(f.store.path(saved), 'utf8'), content);
    }
    for (const link of [
      '',
      'not-a-url',
      'file:///secret',
      'ftp://example.invalid/list',
      'http://user:password@example.invalid/list',
      server.url + '/' + 'a'.repeat(MAX_PLAYLIST_URL_LENGTH),
    ])
      await assert.rejects(f.store.download(link));
  } finally {
    await server.close();
    await f.close();
  }
});

test('cancelling a download during transfer removes the incomplete file', async () => {
  const f = await fixture();
  let started!: () => void;
  const receiving = new Promise<void>((ready) => {
    started = ready;
  });
  const server = await remote((_req, res) => {
    res.write(content);
    started();
  });
  try {
    const controller = new AbortController();
    const download = f.store.download(server.url + '/slow', controller.signal);
    const rejected = assert.rejects(download, /cancelado/);
    await receiving;
    let partials: string[] = [];
    for (let attempt = 0; attempt < 100; attempt++) {
      partials = await readdir(f.uploaded).catch(() => []);
      if (partials.length) break;
      await delay(10);
    }
    assert.equal(partials.length, 1);
    assert.ok(partials[0].endsWith('.tmp'));
    controller.abort();
    await rejected;
    assert.deepEqual(await f.store.list(), []);
    assert.deepEqual(await readdir(f.uploaded), []);
  } finally {
    await server.close();
    await f.close();
  }
});
test('refresh retries a temporary outage and ignores stale partial files', async () => {
  const f = await fixture();
  let calls = 0;
  const server = await remote((_req, res) => {
    calls++;
    if (calls === 2) {
      res.writeHead(503);
      res.end();
      return;
    }
    res.end(calls === 1 ? content : content.replace('prueba', 'reemplazo'));
  });
  try {
    const name = await f.store.download(server.url + '/test');
    await writeFile(f.store.path(name) + '.tmp', 'unfinished');
    await f.store.refresh(name);
    assert.equal(calls, 3);
    assert.match(await readFile(f.store.path(name), 'utf8'), /reemplazo/);
  } finally {
    await server.close();
    await f.close();
  }
});
