import { DatabaseSync } from 'node:sqlite';
import {
  cleanContentTitle,
  explicitTitleYear,
  titleIdentity,
} from '../../../../packages/shared/src/content-title.js';
import { limitedJson } from './gemini.js';

/**
 * Pictures for the titles whose list brings none: films and series are looked up in IMDb's
 * public suggestion service and channels in iptv-org's public logo database.
 *
 * Nothing here runs while a page is being drawn. A page only reads what is already saved
 * (`cached`, one indexed read per card); the lookups happen in the background (`resolve`),
 * a few at a time, and each answer, found or not, is remembered so it is never asked twice.
 * Only the title and its year ever leave the machine, and only towards IMDb: the channel
 * logos come from a database that is downloaded once a week and searched locally.
 */
export type ArtworkItem = {
  id: string;
  name: string;
  category: 'tv' | 'movies' | 'series';
  group?: string;
  year?: number | null;
};

const IMDB = 'https://v3.sg.media-imdb.com/suggestion/';
const TV_CHANNELS = 'https://iptv-org.github.io/api/channels.json';
const TV_LOGOS = 'https://iptv-org.github.io/api/logos.json';
const DAY = 86400000;
const FOUND_FOR = 90 * DAY;
const MISSING_FOR = 3 * DAY;
const TV_DATABASE_FOR = 7 * DAY;
const PARALLEL = 3;

const KINDS: Record<'movies' | 'series', string[]> = {
  movies: ['movie', 'tvMovie', 'video', 'tvSpecial'],
  series: ['tvSeries', 'tvMiniSeries'],
};

const identity = (name: string) => titleIdentity(name.replace(/^[A-Za-z]{2,3}\s*[:|]\s*/, ''));
const countryOf = (name: string) => /^([A-Za-z]{2,3})\s*[:|]/.exec(name)?.[1].toUpperCase() ?? '';

/**
 * A channel name as a list writes it, reduced to what names the channel: "(CAN) BabyTV (S)"
 * and "BabyTV" are the same channel. A lone "&" is kept as "and", so "&FLIX" is not "FLIX".
 */
const tvIdentity = (name: string) =>
  identity(
    name
      .replace(/^\s*\(\s*[A-Za-z]{2,3}\s*\)\s*/, '')
      .replace(/\s*[([]\s*[A-Za-z]\s*[)\]]/g, ' ')
      .replace(/&/g, ' and '),
  );
/** Words a database adds or a list leaves out: "Phoenix Hong Kong" is "Phoenix Hong Kong Channel". */
const GENERIC = ['channel', 'tv', 'television', 'network', 'canal', 'tele'];
/** Bump it when the way names are reduced changes: the saved database is then built again. */
const TV_FORMAT = '2';

/** IMDb serves the same poster at any width; 400 px is what a card needs, not 1000+. */
function sized(url: unknown) {
  if (typeof url !== 'string' || url.length > 400) return null;
  if (!/^https:\/\/m\.media-amazon\.com\/images\/M\/[\w@.-]+$/.test(url)) return null;
  return url.replace(/\._V1_\.(jpg|png)$/i, '._V1_UX400_.$1');
}

export class Artwork {
  // Opened by the first lookup, so a server that never needs it (or has it off) does not
  // create the file or pay for it at start-up.
  private database: DatabaseSync | null = null;
  private running = 0;
  private waiting: (() => void)[] = [];
  private pending = new Map<string, Promise<string>>();
  private tvLoading: Promise<void> | null = null;
  private downUntil = 0;
  private tvDownUntil = 0;
  constructor(
    private path: string,
    private options: {
      enabled?: boolean;
      request?: typeof fetch;
      clock?: () => number;
      /** Country of a channel when its name does not say it, as a two-letter code. */
      country?: string;
    } = {},
  ) {}
  private get db() {
    if (!this.database) {
      this.database = new DatabaseSync(this.path);
      this.database.exec(`PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS art(key TEXT PRIMARY KEY, url TEXT NOT NULL, at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS tvlogo(name TEXT NOT NULL, country TEXT NOT NULL, url TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS tvlogo_name ON tvlogo(name);
        CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
      // Channels refused under an older way of reducing names are looked at again.
      const format = this.database
        .prepare("SELECT value FROM state WHERE key='tvfmt'")
        .get() as any;
      if (format?.value !== TV_FORMAT)
        this.database.exec("DELETE FROM art WHERE key LIKE 'tv:%' AND url=''");
    }
    return this.database;
  }
  private get enabled() {
    return this.options.enabled !== false;
  }
  private now() {
    return (this.options.clock ?? Date.now)();
  }
  private year(item: ArtworkItem) {
    return item.year || explicitTitleYear(item.name) || 0;
  }
  private key(item: ArtworkItem) {
    const name = item.category === 'tv' ? tvIdentity(item.name) : identity(item.name);
    if (!name) return '';
    // "FR | Doble" and "IT | Doble" are two channels: the country in the name is part of the key.
    return item.category === 'tv'
      ? `tv:${name}:${countryOf(item.name)}`
      : `${item.category}:${name}:${this.year(item)}`;
  }
  /** What is already saved. It never waits for the network. */
  cached(items: ArtworkItem[]) {
    const found: Record<string, string> = Object.create(null);
    if (!this.enabled || !items.length) return found;
    const read = this.db.prepare('SELECT url, at FROM art WHERE key=?');
    const limit = this.now() - FOUND_FOR;
    for (const item of items) {
      const key = this.key(item);
      if (!key) continue;
      const row = read.get(key) as { url: string; at: number } | undefined;
      if (row?.url && row.at > limit) found[item.id] = row.url;
    }
    return found;
  }
  /**
   * What a page can say at once about each card, without waiting for the network: its picture,
   * or an empty text when it was already looked for and there is none. What is left out has
   * not been looked for yet. Channels are searched in the database already downloaded, so a
   * page of TV comes complete the first time it is seen.
   */
  known(items: ArtworkItem[]) {
    const known: Record<string, string> = this.cached(items);
    if (!this.enabled || !items.length) return known;
    const read = this.db.prepare('SELECT url, at FROM art WHERE key=?');
    const loadedAt = this.channelsLoadedAt();
    for (const item of items) {
      const key = this.key(item);
      if (!key || known[item.id]) continue;
      const row = read.get(key) as { url: string; at: number } | undefined;
      if (row && !row.url && row.at > this.now() - MISSING_FOR) known[item.id] = '';
      else if (item.category === 'tv' && loadedAt) known[item.id] = this.findChannel(item);
    }
    // An old database still answers; its weekly renewal happens behind the page.
    if (loadedAt && loadedAt <= this.now() - TV_DATABASE_FOR)
      void this.loadChannels(new AbortController().signal).catch(() => {});
    return known;
  }
  /** Looks up, in the background of the page, the titles that are neither saved nor refused. */
  async resolve(items: ArtworkItem[], signal: AbortSignal) {
    const found = this.cached(items);
    if (!this.enabled) return found;
    const read = this.db.prepare('SELECT url, at FROM art WHERE key=?');
    const todo: { item: ArtworkItem; key: string }[] = [];
    for (const item of items) {
      const key = this.key(item);
      if (!key || found[item.id]) continue;
      const row = read.get(key) as { url: string; at: number } | undefined;
      if (row && !row.url && row.at > this.now() - MISSING_FOR) continue;
      todo.push({ item, key });
    }
    await Promise.all(
      todo.map(async ({ item, key }) => {
        let url = this.pending.get(key);
        if (!url) {
          url = this.slot(() => this.lookup(item, signal)).finally(() => this.pending.delete(key));
          this.pending.set(key, url);
        }
        try {
          const value = await url;
          if (value) found[item.id] = value;
        } catch {
          /* A failed lookup is not remembered: the next page asks again, after a pause. */
        }
      }),
    );
    return found;
  }
  /** At most a few lookups at once, whatever the number of pages asking. */
  private async slot<T>(task: () => Promise<T>): Promise<T> {
    if (this.running >= PARALLEL) await new Promise<void>((go) => this.waiting.push(go));
    this.running++;
    try {
      return await task();
    } finally {
      this.running--;
      this.waiting.shift()?.();
    }
  }
  private remember(key: string, url: string) {
    this.db
      .prepare('INSERT OR REPLACE INTO art(key,url,at) VALUES(?,?,?)')
      .run(key, url, this.now());
    return url;
  }
  private async lookup(item: ArtworkItem, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    const key = this.key(item);
    const url =
      item.category === 'tv'
        ? await this.channelLogo(item, signal)
        : await this.imdb(item as ArtworkItem & { category: 'movies' | 'series' }, signal);
    return this.remember(key, url);
  }
  /** An empty text is an answer (no picture); a failure to ask throws and saves nothing. */
  private async imdb(
    item: ArtworkItem & { category: 'movies' | 'series' },
    signal: AbortSignal,
  ): Promise<string> {
    if (this.now() < this.downUntil) throw new Error('Pausa tras un fallo.');
    const wanted = identity(item.name);
    const year = this.year(item);
    const query = wanted.slice(0, 60);
    if (query.length < 2) return '';
    try {
      const first = /^[a-z0-9]/.test(query) ? query[0] : 'x';
      const answer = await (this.options.request ?? fetch)(
        `${IMDB}${first}/${encodeURIComponent(query)}.json`,
        {
          signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
          redirect: 'error',
          headers: { Accept: 'application/json' },
        },
      );
      if (!answer.ok) throw new Error('IMDb no respondió.');
      const data = await limitedJson(answer, 512 * 1024);
      const candidates = (Array.isArray(data?.d) ? data.d : []).filter(
        (entry: any) =>
          KINDS[item.category].includes(String(entry?.qid)) && sized(entry?.i?.imageUrl),
      );
      for (const entry of candidates) {
        const same = identity(String(entry.l ?? '')) === wanted;
        const apart = year && Number(entry.y) ? Math.abs(Number(entry.y) - year) : 0;
        // A film with the same title from another year is another film; a series keeps its
        // title across years. Without the same title, the first answer counts only when the
        // year agrees (or there is no year and the title is long enough not to be a guess).
        const accept = same
          ? item.category === 'series' || apart <= 1
          : year
            ? Number(entry.y) > 0 && apart <= 1
            : wanted.length >= 6;
        if (accept) return sized(entry.i.imageUrl)!;
        // IMDb orders by relevance: when the titles differ, only the first can be trusted.
        if (!same) break;
      }
      return '';
    } catch (error) {
      signal.throwIfAborted();
      this.downUntil = this.now() + 5 * 60000;
      throw error;
    }
  }
  private async channelLogo(item: ArtworkItem, signal: AbortSignal): Promise<string> {
    await this.loadChannels(signal);
    return this.findChannel(item);
  }
  private findChannel(item: ArtworkItem): string {
    const wanted = tvIdentity(item.name);
    if (!wanted) return '';
    const find = this.db.prepare('SELECT DISTINCT country, url FROM tvlogo WHERE name=?');
    let rows = find.all(wanted) as { country: string; url: string }[];
    if (!rows.length && wanted.length >= 8) {
      // Only a generic word apart, and only when it leaves a single candidate: a logo that
      // belongs to another channel is worse than none.
      const words = wanted.split(' ');
      const last = words[words.length - 1];
      const variants = GENERIC.includes(last)
        ? [words.slice(0, -1).join(' ')]
        : GENERIC.map((word) => `${wanted} ${word}`);
      const seen = new Set<string>();
      rows = variants
        .filter((name) => name.length >= 4)
        .flatMap((name) => find.all(name) as { country: string; url: string }[])
        .filter((row) => !seen.has(row.country + row.url) && seen.add(row.country + row.url));
    }
    if (!rows.length) return '';
    if (rows.length === 1) return rows[0].url;
    for (const country of [countryOf(item.name), (this.options.country ?? 'ES').toUpperCase()]) {
      const match = country ? rows.filter((row) => row.country === country) : [];
      if (match.length) return match[0].url;
    }
    // Several channels of other countries share this name: none can be told apart.
    return '';
  }
  /** When the saved channel database was downloaded, or 0 when there is none to search. */
  private channelsLoadedAt() {
    const state = (key: string) =>
      (this.db.prepare('SELECT value FROM state WHERE key=?').get(key) as any)?.value;
    // A database built with an older way of reducing names does not match the new one.
    return state('tvfmt') === TV_FORMAT ? Number(state('tv') || 0) : 0;
  }
  /** The channel database is downloaded once a week, then searched locally. */
  private async loadChannels(signal: AbortSignal) {
    const loadedAt = this.channelsLoadedAt();
    if (loadedAt > this.now() - TV_DATABASE_FOR) return;
    if (this.now() < this.tvDownUntil) {
      if (loadedAt) return;
      throw new Error('Pausa tras un fallo.');
    }
    this.tvLoading ??= this.downloadChannels().finally(() => (this.tvLoading = null));
    try {
      await this.tvLoading;
    } catch (error) {
      signal.throwIfAborted();
      this.tvDownUntil = this.now() + 10 * 60000;
      // An old copy is better than none.
      if (!loadedAt) throw error;
    }
  }
  private async downloadChannels() {
    const get = async (url: string) => {
      const answer = await (this.options.request ?? fetch)(url, {
        signal: AbortSignal.timeout(60000),
        redirect: 'error',
      });
      if (!answer.ok) throw new Error('No se pudo descargar la base de logos.');
      const data = await limitedJson(answer, 24 * 1024 * 1024);
      if (!Array.isArray(data)) throw new Error('Base de logos no válida.');
      return data as Record<string, any>[];
    };
    const [channels, logos] = await Promise.all([get(TV_CHANNELS), get(TV_LOGOS)]);
    // Of each channel, its current logo that is not tied to one particular feed.
    const best = new Map<string, { url: string; score: number }>();
    for (const logo of logos) {
      if (typeof logo.channel !== 'string' || typeof logo.url !== 'string') continue;
      if (!/^https:\/\//.test(logo.url) || logo.url.length > 500) continue;
      const score =
        (logo.in_use === false ? 0 : 4) +
        (logo.feed ? 0 : 2) +
        (/^(PNG|JPEG|WebP)$/i.test(String(logo.format)) ? 1 : 0);
      if (score > (best.get(logo.channel)?.score ?? -1))
        best.set(logo.channel, { url: logo.url, score });
    }
    this.db.exec('DROP TABLE IF EXISTS tvlogo_next');
    this.db.exec(
      'CREATE TABLE tvlogo_next(name TEXT NOT NULL, country TEXT NOT NULL, url TEXT NOT NULL)',
    );
    const put = this.db.prepare('INSERT INTO tvlogo_next VALUES(?,?,?)');
    let batch = 0;
    this.db.exec('BEGIN');
    try {
      for (const channel of channels) {
        const logo = best.get(String(channel.id));
        if (!logo || channel.is_nsfw || channel.closed) continue;
        const names = new Set(
          [channel.name, ...(Array.isArray(channel.alt_names) ? channel.alt_names : [])]
            .filter((value): value is string => typeof value === 'string')
            .map((value) => tvIdentity(cleanContentTitle(value)))
            .filter(Boolean),
        );
        for (const name of names) put.run(name, String(channel.country ?? ''), logo.url);
        // The writes go in small groups so the server keeps answering meanwhile.
        if (++batch % 4000 === 0) {
          this.db.exec('COMMIT');
          await new Promise((go) => setImmediate(go));
          this.db.exec('BEGIN');
        }
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.db.exec('BEGIN');
    try {
      this.db.exec('DROP TABLE tvlogo; ALTER TABLE tvlogo_next RENAME TO tvlogo;');
      this.db.exec('CREATE INDEX IF NOT EXISTS tvlogo_name ON tvlogo(name)');
      this.db.prepare("INSERT OR REPLACE INTO state VALUES('tv',?)").run(String(this.now()));
      this.db.prepare("INSERT OR REPLACE INTO state VALUES('tvfmt',?)").run(TV_FORMAT);
      // A channel that was refused for lack of a database may be found now.
      this.db.exec("DELETE FROM art WHERE key LIKE 'tv:%' AND url=''");
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  close() {
    this.database?.close();
    this.database = null;
  }
}
