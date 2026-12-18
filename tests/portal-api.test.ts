import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { discover, portalConfig, resolvePortals } from '../apps/server/src/portal-api.js';
import { PlaylistStore } from '../apps/server/src/playlist-store.js';

const endpoint = 'https://config.example/portals';
const first = 'https://one.example:2053';
const second = 'https://two.example';
const api = { endpoint, approved: [first, second] };
const query = '/get.php?username=demo&password=a%2Bb&type=m3u_plus&output=ts';
const link = 'https://original.example' + query;
const playlist = '#EXTM3U\n#EXTINF:-1,Demo\nhttps://media.example/channel.ts\n';

test('preview filters invalid, duplicate and unsupported destinations without forwarding source data', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, endpoint);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    return Response.json({
      status: 'success',
      urls: JSON.stringify({
        portal: first + '/',
        portal2: first,
        portal3: 'http://old.example',
        portal4: 'https://user:secret@example.com',
        portal5: second,
      }),
    });
  });
  assert.deepEqual(await discover(endpoint), api.approved);
  assert.throws(() => portalConfig({ endpoint, approved: [] }));
  await assert.rejects(discover('http://bad.example'));
});

test('reject invalid, denied and oversized configuration and expire cached destinations', async (t) => {
  const cache = { time: Date.now(), origins: [second, 'https://unknown.example'] };
  let body: unknown = { status: 'denied', urls: { portal: first } };
  t.mock.method(globalThis, 'fetch', async () => Response.json(body));
  await assert.rejects(discover(endpoint));
  body = 'x'.repeat(270000);
  await assert.rejects(discover(endpoint));
  body = {};
  assert.deepEqual((await resolvePortals(api, cache)).origins, [second]);
  assert.deepEqual(
    (await resolvePortals(api, { ...cache, time: Date.now() - 7 * 86400000 })).origins,
    [],
  );
});

test('refresh persists per-list approval, tries a backup, uses cache offline and respects account rejection', async (t) => {
  const dir = await mkdtemp(resolve('runtime', 'portal-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new PlaylistStore(dir, resolve(dir, 'saved'));
  const calls: string[] = [];
  let offline = false,
    code = 503;
  t.mock.method(globalThis, 'fetch', async (url: URL | string) => {
    calls.push(String(url));
    if (String(url) === endpoint) {
      if (offline) throw new Error('offline');
      return Response.json({
        urls: { portal: 'https://unknown.example', portal2: first, portal3: second },
      });
    }
    if (String(url) === first + query) return new Response(null, { status: code });
    return new Response(playlist);
  });
  const file = await store.download(link, undefined, api);
  assert.deepEqual(calls.splice(0), [endpoint, first + query, second + query]);
  const reopened = new PlaylistStore(dir, resolve(dir, 'saved'));
  assert.equal(await reopened.source(file), link);
  offline = true;
  await reopened.refresh(file);
  assert.deepEqual(calls.splice(0), [endpoint, first + query, second + query]);
  code = 403;
  await assert.rejects(reopened.refresh(file), /403/);
  assert.deepEqual(calls.splice(0), [endpoint, first + query]);
  await reopened.refresh(file, undefined, null);
  assert.deepEqual(calls.splice(0), [link]);
  assert.equal((await reopened.details(file))?.api, undefined);
});
