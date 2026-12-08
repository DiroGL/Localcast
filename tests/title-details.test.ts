import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Catalog } from '../packages/catalog/src/index.js';
import { AssistantService } from '../apps/server/src/assistant/service.js';
import { ProviderData } from '../apps/server/src/assistant/provider.js';

const xtream = (kind: string, id: string) =>
  `https://provider.invalid/${kind}/private-user/private-password/${id}.mp4`;

async function fixture() {
  await mkdir('runtime', { recursive: true });
  const directory = await mkdtemp(resolve('runtime', 'test-details-'));
  const path = resolve(directory, 'list.m3u');
  const entries = [
    ['CINE', 'Matrix (1999)', xtream('movie', '1')],
    ['CINE', 'Sin ficha', xtream('movie', '2')],
    ['CINE', 'Archivo suelto', 'https://files.invalid/suelto.mp4'],
    ['ADULTOS XXX', 'Secreta', xtream('movie', '3')],
    ['SERIES', 'Mi serie (2020) S1 E1', xtream('series', '10')],
    ['SERIES', 'Otra serie (2021) S1 E1', xtream('series', '20')],
    ['TV', 'La 1', xtream('live', '157')],
  ];
  await writeFile(
    path,
    '#EXTM3U\n' +
      entries
        .map(([group, name, url]) => `#EXTINF:-1 group-title="${group}",${name}\n${url}`)
        .join('\n'),
  );
  const catalog = new Catalog(resolve(directory, 'catalog.db'));
  await catalog.import(path);
  const requests: string[] = [];
  const request: typeof fetch = async (url) => {
    const u = new URL(String(url));
    const action = u.searchParams.get('action') || 'info';
    const id = u.searchParams.get('vod_id') || u.searchParams.get('series_id') || '';
    requests.push(id ? `${action}:${id}` : action);
    if (action === 'get_series')
      return Response.json([
        { series_id: 99, name: 'Mi serie (2020)', rating_5based: '4', plot: 'De la lista.' },
        { series_id: 98, name: 'Otra serie (2021)', plot: 'Solo en la lista.', genre: 'Drama' },
      ]);
    if (action === 'get_vod_info' && id === '1')
      return Response.json({
        info: {
          plot: '<b>Un programador</b> descubre la verdad. Más en https://example.com/x',
          genre: 'Acción / Ciencia ficción',
          cast: 'Keanu Reeves, Carrie-Anne Moss',
          director: 'Las Wachowski',
          releasedate: '1999-03-31',
          duration_secs: 8160,
          rating: '8.7',
          rating_5based: '4.35',
          movie_image: 'https://image.tmdb.org/t/p/w600_and_h900_bestv2/cartel.jpg',
          backdrop_path: ['https://image.tmdb.org/t/p/w1280/fondo.jpg'],
        },
      });
    if (action === 'get_vod_info') return Response.json({ info: [] });
    if (action === 'get_series_info' && id === '99')
      return Response.json({
        info: {
          plot: 'Una familia guarda un secreto.',
          cover: 'https://provider.invalid/images/private-user/private-password/portada.jpg',
          backdrop_path: 'javascript:alert(1)',
          releaseDate: '2020-01-01',
        },
      });
    return new Response('', { status: 503 });
  };
  const provider = new ProviderData(resolve(directory, 'assistant.db'), catalog, request);
  const service = new AssistantService(
    catalog,
    directory,
    () => true,
    undefined,
    undefined,
    provider,
  );
  const all = catalog.library({ hideAdult: false, limit: 100 }).items;
  const details = (name: string) =>
    service.details(
      { id: all.find((item) => item.name === name)!.id },
      new AbortController().signal,
    );
  return {
    requests,
    details,
    service,
    async close() {
      provider.close();
      catalog.db.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test('a film gets its synopsis, data and pictures from the provider, asked for once', async () => {
  const f = await fixture();
  try {
    assert.deepEqual((await f.details('Matrix (1999)')).details, {
      plot: 'Un programador descubre la verdad. Más en [enlace]',
      genres: ['Acción', 'Ciencia ficción'],
      cast: ['Keanu Reeves', 'Carrie-Anne Moss'],
      director: 'Las Wachowski',
      year: '1999',
      minutes: 136,
      rating: '4.35/5 · Proveedor',
      poster: 'https://image.tmdb.org/t/p/w600_and_h900_bestv2/cartel.jpg',
      backdrop: 'https://image.tmdb.org/t/p/w1280/fondo.jpg',
    });
    await f.details('Matrix (1999)');
    assert.deepEqual(f.requests, ['get_vod_info:1']);
  } finally {
    await f.close();
  }
});

test('a series is found by name and never hands credentials or odd addresses to the panel', async () => {
  const f = await fixture();
  try {
    const { details } = await f.details('Mi serie (2020)');
    assert.equal(details!.plot, 'Una familia guarda un secreto.');
    assert.equal(details!.year, '2020');
    assert.equal(details!.rating, '4/5 · Proveedor');
    assert.equal(details!.poster, null);
    assert.equal(details!.backdrop, null);
    assert.doesNotMatch(JSON.stringify(details), /private-|javascript/);
    assert.deepEqual(f.requests, ['get_series', 'get_series_info:99']);
  } finally {
    await f.close();
  }
});

test('when the page of a series fails, what the list already said is shown', async () => {
  const f = await fixture();
  try {
    const { details } = await f.details('Otra serie (2021)');
    assert.equal(details!.plot, 'Solo en la lista.');
    assert.deepEqual(details!.genres, ['Drama']);
  } finally {
    await f.close();
  }
});

test('titles without information, TV and hidden adult titles get no sheet', async () => {
  const f = await fixture();
  try {
    for (const name of ['Sin ficha', 'Archivo suelto', 'La 1', 'Secreta'])
      assert.equal((await f.details(name)).details, null, name);
    assert.deepEqual(f.requests, ['get_vod_info:2']);
    await assert.rejects(f.service.details({ id: 5 }, new AbortController().signal), /no válida/);
  } finally {
    await f.close();
  }
});
