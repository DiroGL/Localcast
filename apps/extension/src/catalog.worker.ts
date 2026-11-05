/// <reference lib="webworker" />
import {
  database,
  done,
  read,
  write,
  batch,
  eraseGeneration,
  scan,
  cleanupOrphans,
  lookup,
} from './db.js';
import { parseM3u, lines, isAdult } from './parser.js';
import { sortKey } from '../../../packages/catalog/src/metadata-core.js';
import { searchMatcher } from './search.js';
import { defaultPreferences, type Entry, type Playlist, type Preferences } from './types.js';
import type {
  CatalogStats,
  LibraryItem,
  SeriesDetail,
} from '../../../packages/shared/src/index.js';
type Card = LibraryItem & {
  generation: string;
  order: number;
  sortName: string;
  yearSort: number;
  seasons?: Record<string, number>;
};
const operations = new Map<number, AbortController>();
const emit = (id: number, progress: unknown) => self.postMessage({ id, progress });
async function state() {
  const preferences = { ...defaultPreferences, ...(await read<Preferences>('preferences')) };
  const lists = (await read<Playlist[]>('lists')) ?? [];
  const active = lists.find((l) => l.id === preferences.active) ?? lists[0];
  preferences.active = active?.id ?? '';
  return {
    preferences,
    lists,
    active,
    favorites: new Set((await read<string[]>('favorites')) ?? []),
  };
}
async function activate(list: Playlist) {
  const db = await database(),
    tx = db.transaction('meta', 'readwrite'),
    completion = done(tx),
    store = tx.objectStore('meta');
  const request = store.get('lists');
  request.onsuccess = () => {
    const lists: Playlist[] = request.result ?? [];
    store.put([...lists.filter((l) => l.id !== list.id), list], 'lists');
    const pref = store.get('preferences');
    pref.onsuccess = () =>
      store.put({ ...defaultPreferences, ...pref.result, active: list.id }, 'preferences');
  };
  await completion;
}
async function importList(
  id: number,
  input: { file?: File; url?: string; replace?: string },
  signal: AbortSignal,
) {
  return navigator.locks.request('localcast-catalog-import', { signal }, async () => {
    const generation = crypto.randomUUID();
    const lists = (await state()).lists;
    await cleanupOrphans(new Set(lists.map((list) => list.generation)));
    const previous = lists.find((l) => l.id === input.replace);
    let stream: ReadableStream<Uint8Array>, name: string;
    if (input.file) {
      stream = input.file.stream();
      name = input.file.name;
    } else {
      const response = await fetch(input.url!, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
      });
      if (!response.ok || !response.body)
        throw new Error(`No se pudo descargar la lista (HTTP ${response.status}).`);
      stream = response.body;
      name = previous?.name ?? 'Lista desde enlace';
    }
    let total = 0,
      invalid = 0,
      epg: string | undefined;
    const series = new Map<string, Card>();
    let entries: Entry[] = [],
      cards: Card[] = [];
    let committed = false;
    try {
      for await (const entry of parseM3u(lines(stream, signal), generation, (value) => {
        epg = value;
      })) {
        signal.throwIfAborted();
        if (!entry) {
          invalid++;
          continue;
        }
        entries.push(entry);
        total++;
        if (entry.category === 'series' && entry.seriesId) {
          let card = series.get(entry.seriesId);
          if (!card) {
            card = {
              itemType: 'series',
              id: entry.seriesId,
              name: entry.seriesName!,
              group: entry.group,
              category: 'series',
              logo: entry.logo ?? null,
              year: entry.year ?? null,
              favorite: false,
              episodeCount: 0,
              seasonCount: 0,
              seasons: {},
              generation,
              order: entry.order,
              sortName: sortKey(entry.seriesName!),
              yearSort: entry.yearSort,
            };
            series.set(entry.seriesId, card);
          }
          if (card.itemType === 'series') {
            card.episodeCount++;
            const s = String(entry.season ?? -1);
            card.seasons![s] = (card.seasons![s] ?? 0) + 1;
            card.seasonCount = Object.keys(card.seasons!).length;
          }
        } else cards.push({ ...entry, itemType: 'channel' });
        if (entries.length >= 256) {
          await batch('entries', entries);
          await batch('cards', cards);
          entries = [];
          cards = [];
          emit(id, {
            count: total,
            message: `Organizando ${total.toLocaleString('es')} entradas…`,
          });
        }
      }
      if (!total)
        throw new Error(
          'La lista no contiene entradas HTTP/HTTPS válidas. Se conserva el catálogo anterior.',
        );
      await batch('entries', entries);
      await batch('cards', cards);
      const collections = [...series.values()];
      for (let start = 0; start < collections.length; start += 256) {
        signal.throwIfAborted();
        await batch('cards', collections.slice(start, start + 256));
      }
      signal.throwIfAborted();
      const list: Playlist = {
        id: previous?.id ?? crypto.randomUUID(),
        name,
        url: input.url,
        generation,
        total,
        invalid,
        updated: new Date().toISOString(),
        epg,
      };
      await activate(list);
      committed = true;
      if (previous) await eraseGeneration(previous.generation).catch(() => {});
      return list;
    } catch (error) {
      if (!committed) await eraseGeneration(generation);
      throw error;
    }
  });
}
async function route(path: string, signal: AbortSignal) {
  const { preferences, active, favorites, lists } = await state();
  const url = new URL(path, 'https://localcast.invalid'),
    p = url.searchParams;
  const visible = (c: { name: string; group: string }) =>
    !preferences.hideAdult || !isAdult(c.name, c.group);
  const withFavorite = <T extends { id: string; favorite: boolean }>(c: T): T => ({
    ...c,
    favorite: favorites.has(c.id),
  });
  if (url.pathname === '/api/bootstrap') {
    const stats: CatalogStats = {
      total: 0,
      groups: 0,
      favorites: 0,
      importedAt: active?.updated ?? null,
      source: active?.name ?? null,
      invalid: active?.invalid ?? 0,
      categories: { tv: 0, series: 0, movies: 0 },
      episodes: 0,
    };
    const groups = new Map<string, { name: string; count: number; category: string }>();
    if (active)
      await scan<Card>(
        'cards',
        active.generation,
        (c) => {
          if (!visible(c)) return;
          stats.total++;
          stats.categories[c.category ?? 'tv']++;
          if (favorites.has(c.id)) stats.favorites++;
          if (c.itemType === 'series') stats.episodes += c.episodeCount;
          const key = `${c.category}\0${c.group}`,
            g = groups.get(key) ?? { name: c.group, count: 0, category: c.category ?? 'tv' };
          g.count++;
          groups.set(key, g);
        },
        'generation',
        'next',
        signal,
      );
    stats.groups = groups.size;
    return { stats, groups: [...groups.values()], preferences, lists };
  }
  if (url.pathname === '/api/library' || url.pathname === '/api/catalog') {
    const items: LibraryItem[] = [],
      limit = Math.max(1, Math.min(100, Number(p.get('limit')) || 24)),
      page = Math.max(1, Number(p.get('page')) || 1);
    const query = (p.get('q') ?? '').trim(),
      matcher = searchMatcher(query);
    const direct: LibraryItem[] = [],
      related: LibraryItem[] = [];
    let directCount = 0,
      relatedCount = 0;
    const sort = p.get('sort'),
      index =
        sort === 'source' || sort === 'recent'
          ? 'order'
          : sort === 'year'
            ? 'yearSort'
            : 'sortName';
    const direction = sort === 'name-desc' || sort === 'recent' ? 'prev' : 'next';
    let total = 0;
    const episodeItems: Entry[] = [];
    if (active)
      await scan<Card & Entry>(
        url.pathname === '/api/catalog' ? 'entries' : 'cards',
        active.generation,
        (c) => {
          if (!visible(c) || (p.get('favorites') === '1' && !favorites.has(c.id))) return;
          if (!query && p.get('category') && c.category !== p.get('category')) return;
          if (!query && p.get('group') && c.group !== p.get('group')) return;
          if (p.get('series') && c.seriesId !== p.get('series')) return;
          if (p.has('season') && (c.season ?? -1) !== Number(p.get('season'))) return;
          const match = query ? matcher.match(c.name, c.group, c.category ?? 'tv') : 'direct';
          if (!match) return;
          if (p.get('series')) {
            episodeItems.push(c);
            return;
          }
          if (query) {
            if (match === 'direct') {
              directCount++;
              if (direct.length < page * limit) direct.push(withFavorite(c));
            } else {
              relatedCount++;
              if (related.length < page * limit) related.push(withFavorite(c));
            }
            total++;
            return;
          }
          if (total >= (page - 1) * limit && items.length < limit) items.push(withFavorite(c));
          total++;
        },
        index,
        direction,
        signal,
      );
    if (query && !p.get('series'))
      items.push(...[...direct, ...related].slice((page - 1) * limit, page * limit));
    if (p.get('series')) {
      episodeItems.sort(
        (a, b) =>
          ((a.episode ?? -1) - (b.episode ?? -1) || a.order - b.order) *
          (sort === 'name-desc' ? -1 : 1),
      );
      total = episodeItems.length;
      items.push(
        ...episodeItems
          .slice((page - 1) * limit, page * limit)
          .map((c) => ({ ...withFavorite(c), itemType: 'channel' as const })),
      );
    }
    return {
      items,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      globalSearch: !!query,
      ...(query
        ? { localSearch: { direct: directCount, related: relatedCount, terms: matcher.terms } }
        : {}),
    };
  }
  if (url.pathname.startsWith('/api/series/')) {
    const c = active
      ? await lookup<Card>('cards', [active.generation, url.pathname.split('/').at(-1)!])
      : undefined;
    if (!c || c.itemType !== 'series' || !visible(c))
      throw new Error('La serie ya no está disponible.');
    return {
      ...withFavorite(c),
      seasons: Object.entries(c.seasons ?? {}).map(([number, count]) => ({
        number: Number(number),
        count,
      })),
    };
  }
  if (url.pathname === '/api/assistant/guide/progress')
    return {
      running: false,
      version: (await read<{ version?: string }>('guide'))?.version ?? '',
      total: 0,
      processed: 0,
      failed: 0,
    };
  if (url.pathname === '/api/assistant/guide/snapshot') {
    const guide = await read<{ programmes: { channel: string }[]; version: string }>('guide');
    const channels: { id: string; name: string; programmes: number; order: number }[] = [];
    const programmes: unknown[] = [];
    const mapping = new Map<string, string[]>();
    if (active)
      await scan<Entry>(
        'entries',
        active.generation,
        (c) => {
          if (c.category !== 'tv' || !visible(c)) return;
          channels.push({ id: c.id, name: c.name, order: c.order, programmes: 0 });
          const key = c.tvgId || c.name,
            ids = mapping.get(key) ?? [];
          ids.push(c.id);
          mapping.set(key, ids);
        },
        'category',
        'next',
        signal,
      );
    const counts = new Map<string, number>();
    for (const programme of guide?.programmes ?? [])
      for (const id of mapping.get(programme.channel) ?? []) {
        programmes.push({ ...programme, channel: id });
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    for (const c of channels) c.programmes = counts.get(c.id) ?? 0;
    return {
      version: guide?.version ?? '',
      channels,
      programmes,
      total: programmes.length,
      page: 1,
      pages: 1,
    };
  }
  throw new Error('Esta función aún no está disponible en la extensión.');
}
async function perform(
  id: number,
  method: string,
  input: any,
  signal: AbortSignal,
): Promise<unknown> {
  if (method === 'route') return route(input, signal);
  if (method === 'import') return importList(id, input, signal);
  if (method === 'read') return read(input);
  if (method === 'write') {
    await write(input.key, input.value);
    return true;
  }
  if (method === 'favorite') {
    const db = await database(),
      tx = db.transaction('meta', 'readwrite'),
      completion = done(tx),
      store = tx.objectStore('meta'),
      request = store.get('favorites');
    request.onsuccess = () => {
      const ids = new Set<string>(request.result ?? []);
      if (input.favorite) ids.delete(input.id);
      else ids.add(input.id);
      store.put([...ids], 'favorites');
    };
    await completion;
    return true;
  }
  if (method === 'resolve') {
    const { active, preferences } = await state();
    const entry = active ? await lookup<Entry>('entries', [active.generation, input]) : undefined;
    if (!entry || (preferences.hideAdult && isAdult(entry.name, entry.group)))
      throw new Error('El contenido ya no está disponible.');
    return entry;
  }
  if (method === 'sources') {
    const { active, preferences } = await state();
    const entries: Entry[] = [];
    if (active)
      await scan<Entry>(
        'entries',
        active.generation,
        (c) => {
          if (c.category === 'tv' && (!preferences.hideAdult || !isAdult(c.name, c.group)))
            entries.push(c);
        },
        'category',
        'next',
        signal,
      );
    return entries;
  }
  if (method === 'delete') {
    return navigator.locks.request('localcast-catalog-import', async () => {
      const { lists } = await state(),
        list = lists.find((l) => l.id === input);
      await write(
        'lists',
        lists.filter((l) => l.id !== input),
      );
      if (list) await eraseGeneration(list.generation);
      return true;
    });
  }
  if (method === 'export') {
    const { active, lists, preferences } = await state(),
      entries: Entry[] = [];
    if (active)
      await scan<Entry>(
        'entries',
        active.generation,
        (c) => entries.push(c),
        'order',
        'next',
        signal,
      );
    return {
      format: 'localcast-extension',
      version: 1,
      list: lists.find((l) => l.id === active?.id),
      entries,
      preferences,
      favorites: (await read('favorites')) ?? [],
    };
  }
  throw new Error('Operación no válida.');
}
self.onmessage = (event: MessageEvent) => {
  const { id, method, input } = event.data;
  if (method === 'cancel') {
    operations.get(id)?.abort();
    return;
  }
  const controller = new AbortController();
  operations.set(id, controller);
  void perform(id, method, input, controller.signal)
    .then((result) => self.postMessage({ id, result }))
    .catch((error) =>
      self.postMessage({
        id,
        error: controller.signal.aborted
          ? 'Operación cancelada.'
          : error instanceof Error
            ? error.message
            : 'No se pudo completar la operación.',
      }),
    )
    .finally(() => operations.delete(id));
};
