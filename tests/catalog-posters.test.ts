import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Catalog } from '../packages/catalog/src/index.js';
import { AssistantService } from '../apps/server/src/assistant/service.js';
import { ProviderData } from '../apps/server/src/assistant/provider.js';

const COVER = 'https://image.tmdb.org/t/p/w400/definitiva.jpg';
const list = (url: string) =>
  `#EXTM3U\n#EXTINF:-1 group-title="SERIES",Mi serie (2020) S1 E1\n${url}\n`;

test('the picture a series ends up with is known from the first page, also after the list is reimported', async () => {
  await mkdir('runtime', { recursive: true });
  const directory = await mkdtemp(resolve('runtime', 'test-posters-'));
  const first = resolve(directory, 'lista.m3u');
  const other = resolve(directory, 'otra.m3u');
  await writeFile(first, list('https://provider.invalid/series/user/pass/10.mp4'));
  await writeFile(other, list('https://provider.invalid/series/user/pass/10.mp4'));
  const catalog = new Catalog(resolve(directory, 'catalog.db'));
  await catalog.import(first);
  const requests: string[] = [];
  const request: typeof fetch = async (url) => {
    requests.push(new URL(String(url)).searchParams.get('action') || '');
    return Response.json([{ series_id: 99, name: 'Mi serie (2020)', cover: COVER }]);
  };
  const provider = new ProviderData(resolve(directory, 'assistant.db'), catalog, request);
  const service = new AssistantService(
    catalog,
    directory,
    () => false,
    undefined,
    undefined,
    provider,
  );
  try {
    const card = () => catalog.library({ hideAdult: false, limit: 10 }).items[0];
    assert.equal(
      Object.keys(service.cachedPosters([card()])).length,
      0,
      'nothing is known before the provider is asked',
    );
    const id = card().id;
    const answer = await service.ratings({ ids: [id] }, new AbortController().signal);
    assert.equal(answer.posters[id], COVER);
    assert.deepEqual(requests, ['get_series']);

    // The same list, imported again at the next start-up: a new revision of the catalogue.
    const before = service.revision();
    await new Promise((done) => setTimeout(done, 5));
    await catalog.import(first);
    assert.notEqual(service.revision(), before);
    assert.equal(
      service.cachedPosters([card()])[id],
      COVER,
      'the saved picture survives a reimport',
    );
    await service.ratings({ ids: [id] }, new AbortController().signal);
    assert.deepEqual(
      requests,
      ['get_series'],
      'the provider is not asked for its whole list again',
    );

    // Another list is another account as far as anything saved goes.
    await catalog.import(other);
    assert.equal(Object.keys(service.cachedPosters([card()])).length, 0);
  } finally {
    provider.close();
    catalog.db.close();
    await rm(directory, { recursive: true, force: true });
  }
});
