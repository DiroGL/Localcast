import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Catalog } from '../packages/catalog/src/index.js';
import { expandSearch, SEARCH_RELATIONS } from '../packages/catalog/src/search-relations.js';

test('direct results precede local relationships, with unique IDs across pages, sorts and media types', async () => {
  const dir = await mkdtemp(resolve('runtime', 'test-relations-'));
  const catalog = new Catalog(resolve(dir, 'catalog.db'));
  try {
    const entries = [
      ['TV', 'Z Champions HD', 'live'],
      ['TV', 'A Liga de Campeones HD', 'live'],
      ['TV', 'DAZN F1 HD', 'live'],
      ['TV', 'Eurosport 1', 'live'],
      ['TV', 'La 1 HD', 'live'],
      ['TV', 'Telecinco', 'live'],
      ['TV', 'NBA HD', 'live'],
      ['TV', 'DAZN MotoGP', 'live'],
      ['TV', 'Real Madrid TV', 'live'],
      ['TV', 'BBC News', 'live'],
      ['CINE TERROR', 'El bosque', 'movie'],
      ['CINE SCIENCE FICTION', 'Matrix (1999)', 'movie'],
      ['CINE', 'Champions (2023)', 'movie'],
      ['CINE', 'The Godfather (1972)', 'movie'],
      ['CINE', 'El señor de los anillos (2001)', 'movie'],
      ['CINE', 'The Hobbit (2012)', 'movie'],
      ['SERIES', 'Game of Thrones S1 E1', 'series'],
      ['SERIES', 'Game of Thrones S2 E1', 'series'],
      ['SERIES', 'La casa del dragón S1 E1', 'series'],
      ['ADULTOS XXX', 'Liga de Campeones prohibida', 'live'],
    ];
    const path = resolve(dir, 'test.m3u');
    await writeFile(
      path,
      '#EXTM3U\n' +
        entries
          .map(
            ([group, name, kind], i) =>
              `#EXTINF:-1 group-title="${group}",${name}\nhttps://synthetic.invalid/${kind}/user/key/${i + 1}.ts`,
          )
          .join('\n'),
    );
    await catalog.import(path);
    const find = (query: string) => catalog.library({ query, hideAdult: true, limit: 100 });
    const r = find('champions');
    assert.equal(r.localSearch?.direct, 2);
    assert.equal(r.localSearch?.related, 1);
    assert.ok(r.items.slice(0, 2).every((x) => /champions/i.test(x.name)));
    assert.match(r.items[2].name, /Campeones/);
    assert.equal(new Set(r.items.map((x) => x.id)).size, r.total);
    const pages = Array.from(
      { length: r.pages === 1 ? r.total : 0 },
      (_, i) =>
        catalog.library({ query: 'champions', hideAdult: true, page: i + 1, limit: 1 }).items[0],
    );
    assert.equal(new Set(pages.map((x) => x.id)).size, r.total);
    for (const sort of ['name-desc', 'source', 'year'] as const)
      assert.ok(
        catalog
          .library({ query: 'champions', hideAdult: true, sort })
          .items.slice(0, 2)
          .every((x) => /champions/i.test(x.name)),
      );
    const examples: [string, string][] = [
      ['la champions', 'Campeones'],
      ['dónde puedo ver la champions', 'Campeones'],
      ['chamipons', 'Campeones'],
      ['ver fórmula uno', 'F1'],
      ['dónde ver tenis', 'Eurosport'],
      ['ver basket', 'NBA'],
      ['ver motos', 'MotoGP'],
      ['el madrid', 'Real Madrid'],
      ['quiero ver algo de miedo', 'bosque'],
      ['pelis de ciencia ficción', 'Matrix'],
      ['matrx', 'Matrix'],
      ['el padrino', 'Godfather'],
      ['juego de tronos', 'Game of Thrones'],
      ['lotr', 'anillos'],
      ['la primera', 'La 1'],
      ['tele cinco', 'Telecinco'],
      ['noticias', 'BBC'],
    ];
    for (const [query, expected] of examples)
      assert.ok(
        find(query).items.some((x) => x.name.includes(expected)),
        query,
      );
    assert.ok(find('donde ver champions').items.every((x) => x.category === 'tv'));
    assert.equal(
      find('juego de tronos').items.filter((x) => x.name === 'Game of Thrones').length,
      1,
    );
    assert.equal(find('zzzzzzsincoincidencias').total, 0);
    assert.doesNotMatch(JSON.stringify(r), /user\/key|synthetic.invalid|search_rank|_rank/);
    assert.equal(
      find('liga de campeones').items.some((x) => /prohibida/.test(x.name)),
      false,
    );
    assert.ok(
      catalog
        .library({ query: 'la champions', hideAdult: false })
        .items.some((x) => /prohibida/.test(x.name)),
    );
    assert.equal(
      catalog.library({
        query: 'la champions',
        category: 'series',
        combineFilters: true,
        hideAdult: true,
      }).total,
      0,
    );
    assert.equal(find('champions; DROP TABLE channels; --').total, 0);
    assert.ok(find('Matrix').items.length);
  } finally {
    catalog.close();
    assert.ok(dir.startsWith(resolve('runtime') + sep));
    await rm(dir, { recursive: true, force: true });
  }
});

test('dictionary coverage and bounded parsing preserve numbers and meaningful remaining words', () => {
  assert.ok(SEARCH_RELATIONS.length >= 130);
  assert.match(expandSearch('champions 2')!.expression, /"2"/);
  assert.equal(expandSearch('peliculas')?.category, 'movies');
  assert.equal(expandSearch('quiero ver'), null);
  assert.ok(expandSearch('peliculas de terror')!.terms.includes('terror'));
  assert.ok(
    expandSearch('x'.repeat(2000)) === null ||
      expandSearch('x'.repeat(2000))!.expression.length < 10000,
  );
});
