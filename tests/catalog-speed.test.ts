import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Catalog, adultLabel } from '../packages/catalog/src/index.js';

const runtime = resolve('runtime');
const playlist =
  '#EXTM3U\n' +
  [
    ['Noticias', 'Canal Uno', 'live/1.ts'],
    ['Adultos +18', 'Canal Dos', 'live/2.ts'],
    ['Cine', 'Una película (2024)', 'movie/1.mkv'],
    ['Cine XXX', 'Otra película', 'movie/2.mkv'],
    ['Series', 'Familia S01 E01', 'series/1.mkv'],
    ['Series', 'Familia S02 E01', 'series/2.mkv'],
    ['Adultos', 'Nocturna S01 E01', 'series/3.mkv'],
  ]
    .map(([g, n, p]) => `#EXTINF:-1 group-title="${g}",${n}\nhttps://example.invalid/${p}\n`)
    .join('');

async function fixture() {
  await mkdir(runtime, { recursive: true });
  const directory = await mkdtemp(resolve(runtime, 'test-speed-'));
  const file = resolve(directory, 'sample.m3u');
  const database = resolve(directory, 'catalog.db');
  await writeFile(file, playlist);
  return {
    file,
    database,
    async remove() {
      if (!directory.startsWith(runtime + sep)) throw new Error('Unsafe test path');
      await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    },
  };
}

// Reads of every section, with the adult filter on.
function sections(catalog: Catalog) {
  const series = catalog.library({ category: 'series', hideAdult: true });
  const id = series.items[0].id;
  return {
    stats: catalog.stats(true),
    groups: catalog.groups(true),
    tv: catalog.library({ category: 'tv', hideAdult: true }),
    movies: catalog.library({ category: 'movies', hideAdult: true }),
    series,
    detail: catalog.series(id, true),
    episodes: catalog.page({ seriesId: id, season: 1, hideAdult: true }),
  };
}

test('opening a section does not classify every catalog row again', async () => {
  const f = await fixture();
  const catalog = new Catalog(f.database);
  try {
    await catalog.import(f.file);
    let classified = 0;
    catalog.db.function('is_adult', { deterministic: true }, (name, group) => {
      classified++;
      return Number(adultLabel(String(name)) || adultLabel(String(group)));
    });
    const result = sections(catalog);
    assert.equal(classified, 0);
    assert.equal(result.stats.total, 4);
    assert.equal(result.stats.categories.series, 1);
    assert.deepEqual(
      [result.tv.total, result.movies.total, result.series.total, result.episodes.total],
      [1, 1, 1, 1],
    );
    assert.equal(result.detail?.seasonCount, 2);
  } finally {
    catalog.close();
    await f.remove();
  }
});

test('a catalog saved by an earlier version keeps hiding adult content', async () => {
  const f = await fixture();
  const first = new Catalog(f.database);
  await first.import(f.file);
  // What an earlier version leaves behind: no stored classification.
  first.db.exec("UPDATE channels SET adult=NULL; DELETE FROM metadata WHERE key='adultRules'");
  first.close();
  const catalog = new Catalog(f.database);
  try {
    assert.equal(catalog.stats(true).total, 4);
    assert.equal(catalog.stats().total, 7);
    assert.equal(catalog.library({ category: 'series', hideAdult: true }).total, 1);
  } finally {
    catalog.close();
    await f.remove();
  }
});
