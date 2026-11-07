import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Catalog } from '../packages/catalog/src/index.js';
import { parsePlaylist } from '../packages/catalog/src/m3u.js';

const runtime = resolve('runtime');
async function fixture() {
  const directory = await mkdtemp(resolve(runtime, 'test-catalog-'));
  const playlist = resolve(directory, 'sample.m3u');
  const catalog = new Catalog(resolve(directory, 'catalog.db'));
  return {
    directory,
    playlist,
    catalog,
    async close() {
      catalog.close();
      if (!directory.startsWith(runtime + sep)) throw new Error('Unsafe test path');
      await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    },
  };
}
const content =
  '\uFEFF#EXTM3U\r\n#EXTINF:-1 tvg-name="Cine, especial" group-title="Películas",Acción, aventura\r\nhttps://example.invalid/movie/one.mkv?token=private\r\n#EXTINF:-1 group-title="Deportes",Fútbol HD\r\n#EXTVLCOPT:http-user-agent=My Player\r\nhttps://example.invalid/live/one.ts\r\n#EXTINF:-1 group-title="Deportes",Fútbol HD\r\nhttps://example.invalid/live/one.ts\r\n#EXTINF:-1,No válido\r\nfile:///private.txt\r\n';

test('M3U preserves quoted commas, groups, duplicate alternatives and private metadata', async () => {
  const f = await fixture();
  try {
    await writeFile(f.playlist, content);
    const entries = [];
    for await (const item of parsePlaylist(f.playlist)) entries.push(item);
    assert.equal(entries.length, 4);
    assert.equal(entries[3], null);
    assert.equal(entries[0]?.name, 'Acción, aventura');
    assert.equal(entries[0]?.kind, 'vod');
    assert.equal(entries[1]?.userAgent, 'My Player');
    assert.notEqual(entries[1]?.id, entries[2]?.id);
  } finally {
    await f.close();
  }
});
test('catalog offers accent-insensitive search, private projections, stable favorites and atomic import', async () => {
  const f = await fixture();
  try {
    await writeFile(f.playlist, content);
    const stats = await f.catalog.import(f.playlist);
    assert.equal(stats.total, 3);
    assert.equal(stats.groups, 2);
    assert.equal(stats.invalid, 1);
    const page = f.catalog.page({ query: 'futb' });
    assert.equal(page.total, 2);
    assert.equal('url' in page.items[0], false);
    assert.equal('userAgent' in page.items[0], false);
    assert.equal(JSON.stringify(page).includes('private'), false);
    f.catalog.favorite(page.items[0].id, true);
    assert.equal(f.catalog.page({ favorites: true }).total, 1);
    await f.catalog.import(f.playlist);
    assert.equal(f.catalog.page({ favorites: true }).items[0].id, page.items[0].id);
    assert.equal(f.catalog.page({ query: '" OR ; DROP TABLE channels' }).total, 0);
    await writeFile(f.playlist, '#EXTM3U\n#EXTINF:-1,Broken\nfile:///x\n');
    await assert.rejects(f.catalog.import(f.playlist));
    assert.equal(f.catalog.stats().total, 3);
    assert.equal(f.catalog.page({ favorites: true }).total, 1);
    assert.equal(
      f.catalog.page({ group: 'Películas', limit: 1 }).items[0].name,
      'Acción, aventura',
    );
  } finally {
    await f.close();
  }
});

test('catalog refresh leaves unchanged rows untouched and synchronizes search changes', async () => {
  const f = await fixture();
  try {
    const list = (extra = '', logo = 'old') =>
      '#EXTM3U\n#EXTINF:-1 tvg-logo="https://example.invalid/' +
      logo +
      '.png",Stable\nhttps://example.invalid/stable\n' +
      extra;
    await writeFile(f.playlist, list());
    await f.catalog.import(f.playlist);
    const id = f.catalog.page({}).items[0].id;
    f.catalog.favorite(id, true);
    f.catalog.db.exec(
      'CREATE TABLE audit(action TEXT); CREATE TRIGGER audit_update AFTER UPDATE ON channels BEGIN INSERT INTO audit VALUES(1); END; CREATE TRIGGER audit_delete AFTER DELETE ON channels BEGIN INSERT INTO audit VALUES(2); END;',
    );
    await f.catalog.import(f.playlist);
    assert.equal(f.catalog.db.prepare('SELECT count(*) AS n FROM audit').get()?.n, 0);
    await writeFile(f.playlist, list('#EXTINF:-1,Newcomer\nhttps://example.invalid/new\n', 'new'));
    await f.catalog.import(f.playlist);
    assert.equal(f.catalog.db.prepare('SELECT count(*) AS n FROM audit').get()?.n, 1);
    assert.equal(f.catalog.page({ query: 'Newcomer' }).total, 1);
    assert.equal(f.catalog.page({ favorites: true }).items[0].id, id);
    assert.match(f.catalog.page({ query: 'Stable' }).items[0].logo!, /new.png/);
    await writeFile(f.playlist, list('', 'new'));
    await f.catalog.import(f.playlist);
    assert.equal(f.catalog.page({ query: 'Newcomer' }).total, 0);
    assert.equal(f.catalog.page({ query: 'Stable' }).total, 1);
  } finally {
    await f.close();
  }
});
