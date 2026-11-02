import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Catalog, LIBRARY_VERSION } from '../packages/catalog/src/index.js';
import { episodeMetadata, safeLogo } from '../packages/catalog/src/metadata.js';

const runtime = resolve('runtime');
async function fixture(extra: string[][] = []) {
  const dir = await mkdtemp(resolve(runtime, 'test-library-'));
  const path = resolve(dir, 'library.m3u');
  const catalog = new Catalog(resolve(dir, 'catalog.db'));
  const entries = [
    ['ESPAÑA', 'TV 10', 'https://source.invalid/live/10.ts', 'https://logos.invalid/tv10.png'],
    ['ESPAÑA', 'TV 2', 'https://source.invalid/live/2.ts', 'https://logos.invalid/tv2.png'],
    [
      'CINE COMEDIA',
      'Película (2022)',
      'https://source.invalid/movie/1.mkv',
      'https://logos.invalid/movie.jpg',
    ],
    [
      'SERIES DRAMA',
      'Mi serie (2020) S1 E10',
      'https://source.invalid/series/10.mkv',
      'https://logos.invalid/show.jpg',
    ],
    ['SERIES DRAMA', 'Mi serie (2020) S1 E2', 'https://source.invalid/series/2.mkv', ''],
    ['SERIES DRAMA', 'Mi serie (2020) S1 E1', 'https://source.invalid/series/1.mkv', ''],
    ['SERIES DRAMA', 'Mi serie (2020) S2 E1', 'https://source.invalid/series/21.mkv', ''],
    ['SERIES MISTERIO', 'Mi serie (2020) S2 E2', 'https://source.invalid/series/22.mkv', ''],
    ['SERIES DRAMA', 'Mi serie (2024) S1 E1', 'https://source.invalid/series/new1.mkv', ''],
    ...extra,
  ];
  await writeFile(
    path,
    '#EXTM3U\n' +
      entries
        .map(
          ([group, name, url, logo]) =>
            `#EXTINF:-1 group-title="${group}" tvg-logo="${logo}",${name}\n${url}`,
        )
        .join('\n'),
  );
  await catalog.import(path);
  return {
    catalog,
    path,
    async close() {
      catalog.close();
      if (!dir.startsWith(runtime + sep)) throw Error('Unsafe test path');
      await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    },
  };
}
test('adult visibility covers folders, global search, pagination, series and favorites without deleting data', async () => {
  const f = await fixture([
    ['ADULTOS XXX (+18)', 'Canal reservado', 'https://source.invalid/live/adult.ts', ''],
    ['CINE PELÍCULAS XXX', 'Película reservada', 'https://source.invalid/movie/adult.mkv', ''],
    ['SERIES ADULTOS', 'Serie reservada S1 E1', 'https://source.invalid/series/adult.mkv', ''],
    ['CINE COMEDIA', 'Película reservada 18+', 'https://source.invalid/movie/18.mkv', ''],
    ['CINE COMEDIA', 'Película reservada (+18)', 'https://source.invalid/movie/plus18.mkv', ''],
    ['CINE COMEDIA', 'Distrito 18', 'https://source.invalid/movie/safe18.mkv', ''],
    ['ESPAÑA', 'XXXIII aniversario', 'https://source.invalid/live/safexxx.ts', ''],
    ['SERIES DRAMA', 'Sex Education S1 E1', 'https://source.invalid/series/safe.mkv', ''],
  ]);
  try {
    const all = f.catalog.page({ query: 'reservad' });
    assert.equal(all.total, 5);
    const adultSeries = all.items.find((item) => item.seriesId)!.seriesId!;
    for (const item of all.items) f.catalog.favorite(item.id, true);
    assert.equal(f.catalog.stats().favorites, 5);
    assert.equal(f.catalog.library({ favorites: true, hideAdult: true }).total, 0);
    assert.equal(f.catalog.stats(true).favorites, 0);
    assert.equal(f.catalog.page({ query: 'reservad', hideAdult: true }).total, 0);
    assert.equal(
      f.catalog.library({ query: 'reservad', category: 'tv', hideAdult: true }).total,
      0,
    );
    assert.equal(f.catalog.page({ group: 'ADULTOS XXX (+18)', hideAdult: true }).total, 0);
    assert.equal(f.catalog.page({ seriesId: adultSeries, hideAdult: true }).total, 0);
    assert.equal(f.catalog.series(adultSeries, true), null);
    assert.equal(
      f.catalog.groups(true).some((group) => /XXX|ADULTOS/.test(group.name)),
      false,
    );
    assert.equal(f.catalog.stats(true).total, 12);
    assert.deepEqual(f.catalog.stats(true).categories, { tv: 3, movies: 2, series: 3 });
    const visible = f.catalog.library({ hideAdult: true, limit: 2 });
    assert.equal(visible.total, 8);
    assert.equal(visible.pages, 4);
    for (const name of ['Distrito 18', 'XXXIII aniversario', 'Sex Education']) {
      assert.equal(f.catalog.library({ query: name, hideAdult: true }).total, 1);
    }
    // Switching visibility back on restores the same entries and stars.
    assert.equal(f.catalog.library({ favorites: true, hideAdult: false }).total, 5);
    assert.ok(f.catalog.series(adultSeries));
    assert.equal(f.catalog.stats().total, 17);
  } finally {
    await f.close();
  }
});
test('series are deduplicated across genre folders and preserve remake years and numeric episode order', async () => {
  const f = await fixture();
  try {
    assert.deepEqual(f.catalog.stats().categories, { tv: 2, movies: 1, series: 2 });
    assert.equal(f.catalog.stats().episodes, 6);
    const shows = f.catalog.library({ category: 'series' });
    assert.equal(shows.total, 2);
    const show = shows.items.find((item) => item.name === 'Mi serie (2020)')!;
    const detail = f.catalog.series(show.id)!;
    assert.equal(detail.episodeCount, 5);
    assert.deepEqual(detail.seasons, [
      { number: 1, count: 3 },
      { number: 2, count: 2 },
    ]);
    assert.equal(detail.logo, 'https://logos.invalid/show.jpg');
    assert.equal(f.catalog.page({ seriesId: show.id, season: 2, group: 'SERIES DRAMA' }).total, 2);
    assert.deepEqual(
      f.catalog.page({ seriesId: show.id, season: 1 }).items.map((item) => item.episode),
      [1, 2, 10],
    );
    assert.deepEqual(
      f.catalog
        .page({ seriesId: show.id, season: 1, sort: 'name-desc' })
        .items.map((item) => item.episode),
      [10, 2, 1],
    );
    assert.deepEqual(
      f.catalog.library({ category: 'tv' }).items.map((item) => item.name),
      ['TV 2', 'TV 10'],
    );
    assert.equal(f.catalog.library({ category: 'tv', sort: 'source' }).items[0].name, 'TV 10');
    assert.equal(f.catalog.getMeta('libraryVersion'), LIBRARY_VERSION);
  } finally {
    await f.close();
  }
});
test('search always crosses categories, genre folders, favorites, series and seasons', async () => {
  const f = await fixture();
  try {
    const global = f.catalog.library({
      query: 'Mi serie',
      category: 'tv',
      group: 'ESPAÑA',
      favorites: true,
      seriesId: 'not-a-series',
      season: 99,
    });
    assert.equal(global.globalSearch, true);
    assert.equal(global.total, 2);
    assert.ok(global.items.every((item) => item.itemType === 'series'));
    const movie = f.catalog.page({
      query: 'pelicula',
      category: 'series',
      group: 'SERIES DRAMA',
      season: 99,
      favorites: true,
    });
    assert.equal(movie.total, 1);
    assert.equal(movie.items[0].category, 'movies');
    const json = JSON.stringify(global);
    assert.equal(json.includes('source.invalid'), false);
    assert.equal(json.includes('userAgent'), false);
    const episode = f.catalog.page({ category: 'series' }).items[0];
    f.catalog.favorite(episode.id, true);
    const favorites = f.catalog.library({ favorites: true });
    assert.equal(favorites.total, 1);
    assert.equal(favorites.items[0].itemType, 'series');
    await f.catalog.import(f.path);
    assert.equal(f.catalog.library({ favorites: true }).total, 1);
    assert.equal(f.catalog.library({ sort: 'name;DROP TABLE channels' as never }).total, 5);
  } finally {
    await f.close();
  }
});

test('favorites store whole series, migrate old episode stars and include new episodes after import', async () => {
  const f = await fixture();
  try {
    const episode = f.catalog.page({ category: 'series' }).items[0];
    const showId = episode.seriesId!;
    // Simulate a catalog created by the previous version, then import again.
    f.catalog.db.prepare('INSERT INTO favorites(id) VALUES(?)').run(episode.id);
    await f.catalog.import(f.path);
    assert.deepEqual(
      f.catalog.db
        .prepare('SELECT id FROM favorites')
        .all()
        .map((row) => row.id),
      [showId],
    );
    assert.equal(f.catalog.stats().favorites, 1);
    assert.equal(f.catalog.library({ favorites: true }).items[0].id, showId);
    assert.equal(f.catalog.series(showId)?.favorite, true);
    assert.ok(f.catalog.page({ seriesId: showId }).items.every((item) => item.favorite));
    const text = await import('node:fs/promises').then((fs) => fs.readFile(f.path, 'utf8'));
    await writeFile(
      f.path,
      text +
        '\n#EXTINF:-1 group-title="SERIES DRAMA",Mi serie (2020) S3 E1\nhttps://source.invalid/series/31.mkv',
    );
    await f.catalog.import(f.path);
    const newEpisode = f.catalog.page({ seriesId: showId, season: 3 }).items[0];
    assert.equal(newEpisode.favorite, true);
    assert.equal(f.catalog.stats().favorites, 1);
    f.catalog.favorite(newEpisode.id, false);
    assert.equal(f.catalog.library({ favorites: true }).total, 0);
    f.catalog.favorite(showId, true);
    assert.equal(f.catalog.library({ category: 'series', favorites: true }).total, 1);
    assert.equal(f.catalog.get(episode.id)?.favorite, true);
    f.catalog.favorite(showId, false);
    assert.equal(f.catalog.series(showId)?.favorite, false);
  } finally {
    await f.close();
  }
});
test('episode parsing handles common markers, specials, unknown seasons and safe remote image URLs', () => {
  assert.deepEqual(episodeMetadata('Nombre 2x10 - Final'), {
    title: 'Nombre',
    season: 2,
    episode: 10,
    episodeTitle: 'Final',
  });
  assert.equal(episodeMetadata('Nombre S00E01').season, 0);
  assert.equal(episodeMetadata('Nombre sin números').season, null);
  assert.equal(episodeMetadata('Nombre Temporada 3 Episodio 4').episode, 4);
  assert.equal(safeLogo('javascript:alert(1)'), null);
  assert.equal(safeLogo('file:///private'), null);
  assert.equal(safeLogo('//logos.invalid/a.png'), 'https://logos.invalid/a.png');
});
