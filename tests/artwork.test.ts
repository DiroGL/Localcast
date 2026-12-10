import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Artwork, type ArtworkItem } from '../apps/server/src/assistant/artwork.js';

const IMAGE = 'https://m.media-amazon.com/images/M/MV5BOWUyMGI3NTctYzIwMy00OWU3@._V1_.jpg';
const SIZED = 'https://m.media-amazon.com/images/M/MV5BOWUyMGI3NTctYzIwMy00OWU3@._V1_UX400_.jpg';
const never = new AbortController().signal;

async function artwork(request: typeof fetch, clock = Date.now) {
  await mkdir('runtime', { recursive: true });
  const directory = await mkdtemp(resolve('runtime', 'test-artwork-'));
  return new Artwork(resolve(directory, 'artwork.db'), { request, clock });
}
const film = (name: string, year?: number): ArtworkItem => ({
  id: name,
  name,
  category: 'movies',
  year,
});

test('a film without picture gets IMDb poster, in the size a card needs, even when IMDb names it in another language', async () => {
  const asked: string[] = [];
  const store = await artwork(async (url) => {
    asked.push(String(url));
    return Response.json({
      d: [
        { l: '#Iamhere', y: 2019, qid: 'movie', i: { imageUrl: IMAGE } },
        { l: 'Je suis là', y: 2016, qid: 'short', i: { imageUrl: IMAGE } },
      ],
    });
  });
  const result = await store.resolve([film('#JeSuisLà (2020)', 2020)], never);
  assert.equal(result['#JeSuisLà (2020)'], SIZED);
  assert.match(asked[0], /^https:\/\/v3\.sg\.media-imdb\.com\/suggestion\/j\/jesuisla\.json$/);
  store.close();
});

test('the answer is saved: the page reads it without the network, and nobody asks twice', async () => {
  let calls = 0;
  const store = await artwork(async () => {
    calls++;
    return Response.json({
      d: [{ l: 'The Matrix', y: 1999, qid: 'movie', i: { imageUrl: IMAGE } }],
    });
  });
  const item = film('The Matrix (1999)', 1999);
  assert.deepEqual(Object.keys(store.cached([item])), []);
  await store.resolve([item], never);
  await store.resolve([item], never);
  assert.equal(calls, 1);
  assert.equal(store.cached([item])[item.id], SIZED);
  store.close();
});

test('a film is not given the poster of a remake from another year, and a miss is remembered', async () => {
  let calls = 0;
  const store = await artwork(async () => {
    calls++;
    return Response.json({ d: [{ l: 'Dune', y: 1984, qid: 'movie', i: { imageUrl: IMAGE } }] });
  });
  const item = film('Dune (2021)', 2021);
  assert.equal(Object.keys(await store.resolve([item], never)).length, 0);
  assert.equal(Object.keys(await store.resolve([item], never)).length, 0);
  assert.equal(calls, 1);
  store.close();
});

test('a series takes the series, not the film that shares its words', async () => {
  const store = await artwork(async () =>
    Response.json({
      d: [
        {
          l: 'Money Heist: The Phenomenon',
          y: 2020,
          qid: 'movie',
          i: { imageUrl: 'https://m.media-amazon.com/images/M/FILM@._V1_.jpg' },
        },
        { l: 'Money Heist', y: 2017, qid: 'tvSeries', i: { imageUrl: IMAGE } },
      ],
    }),
  );
  const result = await store.resolve(
    [{ id: 'a', name: 'La casa de papel', category: 'series' }],
    never,
  );
  assert.equal(result.a, SIZED);
  store.close();
});

test('a failure is not saved as "no picture", and lookups pause instead of hammering', async () => {
  let calls = 0;
  const store = await artwork(async () => {
    calls++;
    throw new Error('sin red');
  });
  const items = [film('Una película larga (2020)', 2020), film('Otra película larga (2021)', 2021)];
  assert.equal(Object.keys(await store.resolve(items, never)).length, 0);
  const first = calls;
  assert.equal(Object.keys(await store.resolve(items, never)).length, 0);
  assert.equal(calls, first, 'during the pause nothing is asked');
  assert.deepEqual(Object.keys(store.cached(items)), []);
  store.close();
});

test('nothing but an IMDb image address is ever accepted', async () => {
  const store = await artwork(async () =>
    Response.json({
      d: [{ l: 'Ataque', y: 2020, qid: 'movie', i: { imageUrl: 'https://evil.invalid/x.jpg' } }],
    }),
  );
  assert.equal(Object.keys(await store.resolve([film('Ataque (2020)', 2020)], never)).length, 0);
  store.close();
});

test('channel logos come from a database downloaded once and searched locally', async () => {
  const urls: string[] = [];
  const logo = (channel: string, url: string, extra: object = {}) => ({
    channel,
    feed: null,
    in_use: true,
    format: 'PNG',
    url,
    ...extra,
  });
  const store = await artwork(async (url) => {
    urls.push(String(url));
    if (String(url).endsWith('channels.json'))
      return Response.json([
        { id: 'La1.es', name: 'La 1', alt_names: ['La Uno'], country: 'ES' },
        { id: 'La1.xx', name: 'La 1', alt_names: [], country: 'XX' },
        { id: 'Cuatro.es', name: 'Cuatro', alt_names: [], country: 'ES' },
        { id: 'Dup.fr', name: 'Doble', alt_names: [], country: 'FR' },
        { id: 'Dup.it', name: 'Doble', alt_names: [], country: 'IT' },
        { id: 'Adult.es', name: 'Solo adultos', alt_names: [], country: 'ES', is_nsfw: true },
      ]);
    return Response.json([
      logo('La1.es', 'https://logos.example/la1.png'),
      logo('La1.xx', 'https://logos.example/la1xx.png'),
      logo('Cuatro.es', 'https://logos.example/old.png', { feed: 'HD', in_use: false }),
      logo('Cuatro.es', 'https://logos.example/cuatro.png'),
      logo('Dup.fr', 'https://logos.example/fr.png'),
      logo('Dup.it', 'https://logos.example/it.png'),
      logo('Adult.es', 'https://logos.example/adult.png'),
    ]);
  });
  const tv = (id: string, name: string): ArtworkItem => ({ id, name, category: 'tv' });
  const result = await store.resolve(
    [
      tv('1', 'ES: LA 1 HD'),
      tv('2', 'Cuatro FHD'),
      tv('3', 'La Uno'),
      tv('4', 'Doble'),
      tv('5', 'FR | Doble'),
      tv('6', 'Canal que no existe'),
      tv('7', 'Solo adultos'),
    ],
    never,
  );
  assert.equal(result['1'], 'https://logos.example/la1.png');
  assert.equal(result['2'], 'https://logos.example/cuatro.png');
  assert.equal(result['3'], 'https://logos.example/la1.png');
  // The same name in two other countries cannot be told apart; with the country in the name it can.
  assert.equal(result['4'], undefined);
  assert.equal(result['5'], 'https://logos.example/fr.png');
  assert.equal(result['6'], undefined);
  assert.equal(result['7'], undefined);
  const downloads = urls.length;
  await store.resolve([tv('8', 'Cuatro HD')], never);
  assert.equal(urls.length, downloads, 'the database is not downloaded again');
  store.close();
});

test('channel names with the tags of a list still find their logo, without confusing channels', async () => {
  const store = await artwork(async (url) => {
    if (String(url).endsWith('channels.json'))
      return Response.json([
        { id: 'Baby.uk', name: 'BabyTV', alt_names: [], country: 'UK' },
        { id: 'Phoenix.hk', name: 'Phoenix Hong Kong Channel', alt_names: [], country: 'HK' },
        { id: 'Flix.us', name: 'FLIX', alt_names: [], country: 'US' },
        { id: 'AndFlix.in', name: '&flix', alt_names: [], country: 'IN' },
        { id: 'Sport.a', name: 'Sport Plus Channel', alt_names: [], country: 'AA' },
        { id: 'Sport.b', name: 'Sport Plus Network', alt_names: [], country: 'BB' },
        { id: 'Antena.es', name: 'Antena 3', alt_names: [], country: 'ES' },
      ]);
    const logo = (channel: string, name: string) => ({
      channel,
      feed: null,
      in_use: true,
      format: 'PNG',
      url: `https://logos.example/${name}.png`,
    });
    return Response.json([
      logo('Baby.uk', 'baby'),
      logo('Phoenix.hk', 'phoenix'),
      logo('Flix.us', 'flix'),
      logo('AndFlix.in', 'andflix'),
      logo('Sport.a', 'sporta'),
      logo('Sport.b', 'sportb'),
      logo('Antena.es', 'antena'),
    ]);
  });
  const tv = (id: string, name: string): ArtworkItem => ({ id, name, category: 'tv' });
  const result = await store.resolve(
    [
      tv('1', '(CAN) BabyTV (S)'),
      tv('2', 'BabyTV [D] HD'),
      tv('3', '(CAN) Phoenix Hong Kong'),
      tv('4', '&FLIX (D)'),
      tv('5', 'FLIX'),
      tv('6', 'Sport Plus'),
      tv('7', 'Antena 3 TV'),
      tv('8', 'Hong'),
    ],
    never,
  );
  assert.equal(result['1'], 'https://logos.example/baby.png');
  assert.equal(result['2'], 'https://logos.example/baby.png');
  // "Channel" is a word a list leaves out: only one candidate, so it is the one.
  assert.equal(result['3'], 'https://logos.example/phoenix.png');
  // "&FLIX" and "FLIX" are two channels.
  assert.equal(result['4'], 'https://logos.example/andflix.png');
  assert.equal(result['5'], 'https://logos.example/flix.png');
  // Two candidates of other countries: none is chosen.
  assert.equal(result['6'], undefined);
  assert.equal(result['7'], 'https://logos.example/antena.png');
  // Too short to complete with a generic word.
  assert.equal(result['8'], undefined);
  store.close();
});

test('a channel database built with an older way of naming is built again, and old refusals are forgotten', async () => {
  await mkdir('runtime', { recursive: true });
  const path = resolve(await mkdtemp(resolve('runtime', 'test-artwork-')), 'artwork.db');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE art(key TEXT PRIMARY KEY, url TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE tvlogo(name TEXT NOT NULL, country TEXT NOT NULL, url TEXT NOT NULL);
    CREATE TABLE state(key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  old.prepare("INSERT INTO state VALUES('tv',?)").run(String(Date.now()));
  old.prepare("INSERT INTO art VALUES('tv:phoenix hong kong:','',?)").run(Date.now());
  old.close();
  let downloads = 0;
  const store = new Artwork(path, {
    request: async (url) => {
      downloads++;
      if (String(url).endsWith('channels.json'))
        return Response.json([
          { id: 'P.hk', name: 'Phoenix Hong Kong Channel', alt_names: [], country: 'HK' },
        ]);
      return Response.json([
        {
          channel: 'P.hk',
          feed: null,
          in_use: true,
          format: 'PNG',
          url: 'https://logos.example/p.png',
        },
      ]);
    },
  });
  const item: ArtworkItem = { id: '1', name: 'Phoenix Hong Kong', category: 'tv' };
  assert.deepEqual(Object.keys(store.cached([item])), [], 'the old refusal is not kept');
  const result = await store.resolve([item], never);
  assert.equal(result['1'], 'https://logos.example/p.png');
  assert.equal(downloads, 2);
  store.close();
});

test('a page already knows which channels have a logo and which have none, without asking again', async () => {
  let downloads = 0;
  const store = await artwork(async (url) => {
    downloads++;
    if (String(url).endsWith('channels.json'))
      return Response.json([
        { id: 'Cuatro.es', name: 'Cuatro', alt_names: [], country: 'ES' },
        { id: 'La1.es', name: 'La 1', alt_names: [], country: 'ES' },
      ]);
    return Response.json(
      ['Cuatro.es', 'La1.es'].map((channel) => ({
        channel,
        feed: null,
        in_use: true,
        format: 'PNG',
        url: `https://logos.example/${channel}.png`,
      })),
    );
  });
  const tv = (id: string, name: string): ArtworkItem => ({ id, name, category: 'tv' });
  // Before the channel database exists nothing is settled: the page asks for it later.
  assert.deepEqual({ ...store.known([tv('1', 'Cuatro HD')]) }, {});
  await store.resolve([tv('1', 'Cuatro HD')], never);
  // Channels never asked for are answered from the saved database, found or not.
  assert.deepEqual(
    { ...store.known([tv('2', 'ES: LA 1 FHD'), tv('3', 'Canal que no existe')]) },
    { '2': 'https://logos.example/La1.es.png', '3': '' },
  );
  assert.equal(downloads, 2);
  store.close();
});

test('a title that was already looked for and has no poster is known to have none', async () => {
  const store = await artwork(async () => Response.json({ d: [] }));
  const item = film('Una que nadie conoce (2020)', 2020);
  assert.deepEqual({ ...store.known([item]) }, {});
  await store.resolve([item], never);
  assert.deepEqual({ ...store.known([item]) }, { [item.id]: '' });
  store.close();
});

test('looking up what is saved costs the page next to nothing', async () => {
  const store = await artwork(async () =>
    Response.json({ d: [{ l: 'Cualquiera', y: 2020, qid: 'movie', i: { imageUrl: IMAGE } }] }),
  );
  const items = Array.from({ length: 60 }, (_, index) =>
    film(`Película número ${index} (2020)`, 2020),
  );
  await store.resolve(items.slice(0, 30), never);
  const started = performance.now();
  for (let round = 0; round < 50; round++) store.cached(items);
  const each = (performance.now() - started) / 50;
  // A whole page of 60 cards, half of them found, answers in well under a frame.
  assert.ok(each < 5, `cached() tardó ${each.toFixed(2)} ms por página`);
  console.log(`cached(): ${each.toFixed(3)} ms por página de 60 tarjetas`);
  store.close();
});

test('it can be switched off, and then nothing is asked', async () => {
  await mkdir('runtime', { recursive: true });
  const directory = await mkdtemp(resolve('runtime', 'test-artwork-'));
  let calls = 0;
  const store = new Artwork(resolve(directory, 'artwork.db'), {
    enabled: false,
    request: async () => {
      calls++;
      return Response.json({});
    },
  });
  assert.equal(
    Object.keys(await store.resolve([film('Algo largo (2020)', 2020)], never)).length,
    0,
  );
  assert.equal(calls, 0);
  store.close();
});
