import { DatabaseSync } from 'node:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';
import { titleIdentity } from '../../../../packages/shared/src/content-title.js';
import { createHash } from 'node:crypto';
import { adultLabel, type Catalog } from '../../../../packages/catalog/src/index.js';
import type {
  Channel,
  LibraryItem,
  PrivateChannel,
  TitleDetails,
} from '../../../../packages/shared/src/index.js';
import { normalized, type AssistantIntent } from '../../../../packages/shared/src/assistant.js';
import { limitedJson } from './gemini.js';
import { archiveId } from '../../../../packages/shared/src/catchup.js';
import { programmeMatcher } from './programme-search.js';

type Provider = { origin: string; username: string; password: string; id: string };
type Metadata = {
  id: string;
  name: string;
  rating: string | null;
  plot: string;
  genre: string;
  cover?: string | null;
};
type Programme = {
  channel: string;
  title: string;
  description: string;
  start: number;
  end: number;
  zone: string;
  archive: boolean;
  days: number;
  updated: number;
};
export function providerSource(url: string): Provider | null {
  try {
    const u = new URL(url),
      m = /^\/(?:(?:live|movie|series)\/)?([^/]+)\/([^/]+)\/(\d+)(?:\.[\w]+)?$/.exec(u.pathname);
    return m && ['http:', 'https:'].includes(u.protocol)
      ? {
          origin: u.origin,
          username: decodeURIComponent(m[1]),
          password: decodeURIComponent(m[2]),
          id: m[3],
        }
      : null;
  } catch {
    return null;
  }
}
export function providerRating(value: Record<string, unknown>) {
  const five = Number(value.rating_5based),
    ten = Number(value.rating);
  if (value.rating_5based !== '' && Number.isFinite(five) && five > 0 && five <= 5)
    return `${five}/5 · Proveedor`;
  // Do not infer the scale of rating without a corroborating five-point value.
  if (value.rating !== '' && Number.isFinite(ten) && ten > 0 && ten <= 10)
    return `${ten} · Proveedor (escala no indicada)`;
  return null;
}
function clean(value: unknown, max = 500) {
  return typeof value === 'string'
    ? value
        .replace(/<[^>]*>/g, '')
        .replace(/https?:\/\/\S+/gi, '[enlace]')
        .slice(0, max)
    : '';
}
// A picture's address reaches the panel, so one that carries the account is left out.
function picture(value: unknown, p: Provider) {
  const text = Array.isArray(value) ? value[0] : value;
  if (typeof text !== 'string' || text.length > 1000) return null;
  try {
    const url = new URL(text);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    const parts = [
      ...url.pathname.split('/').map(decodeURIComponent),
      ...url.searchParams.values(),
    ];
    return parts.includes(p.username) || parts.includes(p.password) ? null : url.href;
  } catch {
    return null;
  }
}
function list(value: unknown, pattern: RegExp, most: number) {
  return clean(value, 2000)
    .split(pattern)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, most);
}
function titleDetails(info: Record<string, unknown>, p: Provider): TitleDetails | null {
  const date = info.releasedate || info.release_date || info.releaseDate || info.year;
  const clock = /^(\d{1,2}):(\d\d):(\d\d)$/.exec(String(info.duration || ''));
  const seconds =
    Number(info.duration_secs) ||
    (clock ? Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]) : 0);
  const details: TitleDetails = {
    plot: clean(info.plot || info.description, 1200).trim(),
    genres: list(info.genre, /[,/|]/, 4),
    cast: list(info.cast || info.actors, /,/, 8),
    director: clean(info.director, 200).trim(),
    year: /\b(19|20)\d\d\b/.exec(String(date || ''))?.[0] || '',
    minutes: seconds > 0 ? Math.round(seconds / 60) : 0,
    rating: providerRating(info),
    poster: picture(info.cover_big, p) || picture(info.movie_image, p) || picture(info.cover, p),
    backdrop: picture(info.backdrop_path, p),
  };
  return Object.values(details).some((value) => (Array.isArray(value) ? value.length : value))
    ? details
    : null;
}
function epgText(value: unknown) {
  if (typeof value !== 'string') return '';
  if (value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    const decoded = Buffer.from(value, 'base64').toString('utf8');
    if (!/[\u0000-\u0008\ufffd]/.test(decoded)) value = decoded;
  }
  return clean(value, 1200);
}
export function dayKey(seconds: number, zone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(seconds * 1000));
  return ['year', 'month', 'day'].map((t) => parts.find((p) => p.type === t)?.value).join('-');
}
export function matchesWhen(
  p: Pick<Programme, 'start' | 'end' | 'zone'>,
  when: AssistantIntent['when'],
  now: number,
) {
  if (when === 'now') return p.start <= now && p.end > now;
  if (when === 'next') return p.start > now && p.start <= now + 86400;
  const target =
    when === 'yesterday' || when === 'tomorrow'
      ? new Date(dayKey(now, p.zone) + 'T12:00:00Z').getTime() / 1000 +
        (when === 'yesterday' ? -86400 : 86400)
      : now;
  if (dayKey(p.start, p.zone) !== dayKey(target, p.zone)) return false;
  if (when === 'tonight')
    return (
      Number(
        new Intl.DateTimeFormat('en-GB', {
          timeZone: p.zone,
          hour: '2-digit',
          hourCycle: 'h23',
        }).format(new Date(p.start * 1000)),
      ) >= 20
    );
  return true;
}
function titleKey(s: string) {
  return titleIdentity(s);
}

export class ProviderData {
  readonly db: DatabaseSync;
  private scope = '';
  guideProgress = { running: false, total: 0, processed: 0, failed: 0 };
  private queryBudget = { bytes: 0, calls: 0 };
  private refreshBudget = new AsyncLocalStorage<{ bytes: number; calls: number }>();
  private metadataLoads = new Map<string, Promise<any>>();
  private sheets = new Map<string, { details: TitleDetails | null; updated: number }>();
  withBudget<T>(task: () => Promise<T>) {
    return this.refreshBudget.run({ bytes: 0, calls: 0 }, task);
  }
  beginBudget() {
    const budget = this.refreshBudget.getStore();
    if (budget) {
      budget.bytes = 0;
      budget.calls = 0;
      return;
    }
    this.queryBudget = { bytes: 0, calls: 0 };
  }
  constructor(
    path: string,
    private catalog: Catalog,
    private request: typeof fetch = fetch,
    private clock = Date.now,
  ) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA user_version=1;
      CREATE TABLE IF NOT EXISTS meta(scope TEXT, kind TEXT, id TEXT, name TEXT, rating TEXT, plot TEXT, genre TEXT, updated INTEGER, PRIMARY KEY(scope,kind,id));
      CREATE TABLE IF NOT EXISTS guide(channel TEXT,start INTEGER,end INTEGER,title TEXT,description TEXT,zone TEXT,archive INTEGER,days INTEGER,updated INTEGER,PRIMARY KEY(channel,start,end));
      CREATE INDEX IF NOT EXISTS guide_time ON guide(start,end);
      CREATE TABLE IF NOT EXISTS coverage(channel TEXT PRIMARY KEY,updated INTEGER,error INTEGER);
      CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY,value TEXT);`);
    // A cache written before posters were kept is asked for again.
    if (!this.db.prepare("SELECT 1 FROM pragma_table_info('meta') WHERE name='cover'").get())
      this.db.exec(
        "ALTER TABLE meta ADD COLUMN cover TEXT; DELETE FROM state WHERE key LIKE 'meta:%';",
      );
  }
  /**
   * The provider's list of films or series, ready to be looked up. Reading and comparing
   * thousands of rows for every card held up the whole server while a page was drawn.
   */
  private indexes = new Map<
    string,
    { at: number; byId: Map<string, Metadata>; byName: Map<string, Metadata[]> }
  >();
  private index(cacheId: string, at: number, rows: Metadata[]) {
    const byId = new Map<string, Metadata>();
    const byName = new Map<string, Metadata[]>();
    for (const row of rows) {
      byId.set(row.id, row);
      const key = titleKey(row.name);
      const named = byName.get(key);
      if (named) named.push(row);
      else byName.set(key, [row]);
    }
    const index = { at, byId, byName };
    this.indexes.set(cacheId, index);
    return index;
  }
  setScope(scope: string, guideScope = scope) {
    if (this.scope === scope) return;
    this.scope = scope;
    this.sheets.clear();
    this.indexes.clear();
    const previousGuide = this.db
      .prepare("SELECT value FROM state WHERE key='guide-scope'")
      .get()?.value;
    // Every start-up reimports the list, which gives the catalogue a new revision. What the
    // provider said about its films and series does not depend on that: it is kept apart by
    // account and renewed every 24 hours, so it only goes when the list itself is another one.
    // Wiping it on each import made the next page download the provider's whole list again
    // and hold the pictures back until it arrived.
    if (previousGuide !== guideScope)
      this.db.exec(
        "DELETE FROM meta; DELETE FROM state WHERE key LIKE 'meta:%'; DELETE FROM guide; DELETE FROM coverage;",
      );
    this.db.prepare("INSERT OR REPLACE INTO state VALUES('scope',?)").run(scope);
    this.db.prepare("INSERT OR REPLACE INTO state VALUES('guide-scope',?)").run(guideScope);
  }
  close() {
    this.db.close();
  }
  async api(p: Provider, action: string, extra: Record<string, string>, signal: AbortSignal) {
    const budget = this.refreshBudget.getStore() || this.queryBudget;
    if (++budget.calls > 90 || budget.bytes >= 64 * 1024 * 1024)
      throw new Error(
        'Se alcanzó el límite de actualización. Limita la consulta por canal o título.',
      );
    const url = new URL('/player_api.php', p.origin);
    for (const [k, v] of Object.entries({
      username: p.username,
      password: p.password,
      ...(action ? { action } : {}),
      ...extra,
    }))
      url.searchParams.set(k, v);
    try {
      return await limitedJson(
        await this.request(url, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
          redirect: 'error',
        }),
        32 * 1024 * 1024,
        (bytes) => {
          budget.bytes += bytes;
          if (budget.bytes > 64 * 1024 * 1024) throw new Error('Límite de datos.');
        },
      );
    } catch {
      if (signal.aborted) throw new Error('Consulta cancelada.');
      throw new Error(
        'No se pudieron consultar los metadatos del proveedor. Se conservan los datos guardados.',
      );
    }
  }
  private sources(hideAdult: boolean) {
    return this.catalog.liveSources(hideAdult);
  }
  status(hideAdult: boolean) {
    const visible = new Set(this.sources(hideAdult).map((x) => x.id));
    const rows = this.db
      .prepare('SELECT channel,updated FROM coverage WHERE error=0')
      .all()
      .filter((x) => visible.has(String(x.channel)));
    const count = this.db
      .prepare('SELECT channel,count(*) AS n FROM guide GROUP BY channel')
      .all()
      .filter((x) => visible.has(String(x.channel)))
      .reduce((n, x) => n + Number(x.n), 0);
    return {
      channels: rows.length,
      programmes: count,
      updatedAt: rows.length
        ? new Date(Math.min(...rows.map((x) => Number(x.updated)))).toISOString()
        : null,
    };
  }
  guideVersion() {
    const row = this.db
      .prepare('SELECT COALESCE(MAX(updated),0) AS updated, COUNT(*) AS channels FROM coverage')
      .get()!;
    return String(row.updated) + ':' + String(row.channels) + ':' + this.scope;
  }
  tvGuide(hideAdult: boolean, channel = '', page = 1) {
    const visible = new Map(this.sources(hideAdult).map((x) => [x.id, x.name]));
    const rows = (
      this.db
        .prepare(
          'SELECT channel,title,description,start,end,zone,updated FROM guide ORDER BY start,channel',
        )
        .all() as unknown as Programme[]
    ).filter(
      (x) => visible.has(x.channel) && (!hideAdult || !adultLabel(x.title + ' ' + x.description)),
    );
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.channel, (counts.get(row.channel) || 0) + 1);
    const matches = rows.filter((x) => !channel || x.channel === channel);
    const summary = page === 0;
    const complete = page === -1;
    const pages = Math.max(1, Math.ceil(matches.length / 1000));
    page = Math.min(pages, Math.max(1, Math.floor(page) || 1));
    return {
      channels: [...visible].map(([id, name], order) => ({
        id,
        name,
        order,
        programmes: counts.get(id) || 0,
      })),
      version: this.guideVersion(),
      programmes: summary ? [] : complete ? matches : matches.slice((page - 1) * 1000, page * 1000),
      total: matches.length,
      page,
      pages,
    };
  }
  async refresh(
    query: string,
    hideAdult: boolean,
    signal: AbortSignal,
    options: { onlyStale?: boolean; channelId?: string } = {},
  ) {
    return this.refreshBudget.run({ bytes: 0, calls: 0 }, () =>
      this.refreshData(query, hideAdult, signal, options),
    );
  }
  private async refreshData(
    query: string,
    hideAdult: boolean,
    signal: AbortSignal,
    options: { onlyStale?: boolean; channelId?: string } = {},
  ) {
    const q = normalized(query);
    const all = this.sources(hideAdult).filter((x) =>
      options.channelId ? x.id === options.channelId : !q || normalized(x.name).includes(q),
    );
    const selected = all.filter((x) => {
      if (!options.onlyStale) return true;
      const coverage = this.db
        .prepare('SELECT updated,error FROM coverage WHERE channel=?')
        .get(x.id);
      return !coverage || Number(coverage.updated) <= this.clock() - 3600000;
    });
    this.guideProgress = { running: true, total: selected.length, processed: 0, failed: 0 };
    try {
      let completed = 0,
        failed = 0;
      const providers = new Map<string, Promise<{ zone: string; archives: Map<string, number> }>>();
      const providerInfo = (p: Provider) => {
        const key = createHash('sha256')
          .update(JSON.stringify([p.origin, p.username, p.password]))
          .digest('hex');
        let promise = providers.get(key);
        if (!promise) {
          promise = (async () => {
            let info: any = {};
            try {
              info = await this.api(p, '', {}, signal);
            } catch {
              signal.throwIfAborted();
            }
            let zone = String(info.server_info?.timezone || 'UTC');
            try {
              new Intl.DateTimeFormat('es', { timeZone: zone }).format();
            } catch {
              zone = 'UTC';
            }
            let streams: any = [];
            try {
              streams = await this.api(p, 'get_live_streams', {}, signal);
            } catch {
              signal.throwIfAborted();
            }
            const archives = new Map<string, number>();
            if (Array.isArray(streams))
              for (const s of streams)
                if (Number(s.tv_archive) === 1 && Number(s.tv_archive_duration) > 0)
                  archives.set(String(s.stream_id), Math.min(365, Number(s.tv_archive_duration)));
            return { zone, archives };
          })();
          providers.set(key, promise);
        }
        return promise;
      };
      for (let offset = 0; offset < selected.length; offset += 2) {
        if (offset % 20 === 0) this.beginBudget();
        await Promise.allSettled(
          selected.slice(offset, offset + 2).map(async (channel) => {
            signal.throwIfAborted();
            const p = providerSource(channel.url);
            if (!p) {
              failed++;
              this.db
                .prepare('INSERT OR REPLACE INTO coverage VALUES(?,?,1)')
                .run(channel.id, this.clock());
              this.guideProgress.processed++;
              this.guideProgress.failed++;
              return;
            }
            try {
              const { zone, archives } = await providerInfo(p);
              let result: any;
              try {
                result = await this.api(p, 'get_simple_data_table', { stream_id: p.id }, signal);
              } catch {
                signal.throwIfAborted();
              }
              let listings: any[] = Array.isArray(result?.epg_listings) ? result.epg_listings : [];
              // Some providers return archive-only data here. Request current/upcoming EPG explicitly.
              if (
                !listings.some(
                  (x) => Number(x?.stop_timestamp ?? x?.end_timestamp) > this.clock() / 1000,
                )
              ) {
                try {
                  const next = await this.api(
                    p,
                    'get_short_epg',
                    { stream_id: p.id, limit: '1000' },
                    signal,
                  );
                  if (Array.isArray(next?.epg_listings))
                    listings = [...listings, ...next.epg_listings];
                  if (!result && !Array.isArray(next?.epg_listings)) throw new Error();
                } catch {
                  signal.throwIfAborted();
                  if (!result) throw new Error();
                }
              }
              if (!Array.isArray(result?.epg_listings) && !listings.length) throw new Error();
              signal.throwIfAborted();
              const now = this.clock(),
                rows: Programme[] = [];
              for (const x of listings.slice(0, 1250)) {
                if (!x || typeof x !== 'object') continue;
                const start = Number(x.start_timestamp),
                  end = Number(x.stop_timestamp ?? x.end_timestamp);
                if (
                  !Number.isFinite(start) ||
                  !Number.isFinite(end) ||
                  start >= end ||
                  start < now / 1000 - 7 * 86400 ||
                  end > now / 1000 + 14 * 86400
                )
                  continue;
                const title = epgText(x.title).slice(0, 200);
                if (!title) continue;
                rows.push({
                  channel: channel.id,
                  title,
                  description: epgText(x.description),
                  start,
                  end,
                  zone,
                  archive: x.has_archive === undefined || Number(x.has_archive) === 1,
                  days: archives.get(p.id) || 0,
                  updated: now,
                });
              }
              if (
                !rows.length &&
                this.db.prepare('SELECT 1 FROM guide WHERE channel=? LIMIT 1').get(channel.id)
              )
                throw new Error('Guía vacía; se conserva la anterior.');
              this.db.exec('BEGIN');
              try {
                this.db.prepare('DELETE FROM guide WHERE channel=?').run(channel.id);
                const put = this.db.prepare(
                  'INSERT OR IGNORE INTO guide VALUES(?,?,?,?,?,?,?,?,?)',
                );
                for (const r of rows)
                  put.run(
                    r.channel,
                    r.start,
                    r.end,
                    r.title,
                    r.description,
                    r.zone,
                    Number(r.archive),
                    r.days,
                    r.updated,
                  );
                this.db
                  .prepare('INSERT OR REPLACE INTO coverage VALUES(?,?,0)')
                  .run(channel.id, now);
                this.db.exec('COMMIT');
              } catch (e) {
                this.db.exec('ROLLBACK');
                throw e;
              }
              completed++;
            } catch {
              signal.throwIfAborted();
              failed++;
              this.db
                .prepare('INSERT OR REPLACE INTO coverage VALUES(?,?,1)')
                .run(channel.id, this.clock());
            } finally {
              this.guideProgress.processed++;
              this.guideProgress.failed = failed;
            }
          }),
        );
        signal.throwIfAborted();
      }
      this.db.prepare('DELETE FROM guide WHERE end<?').run(this.clock() / 1000 - 7 * 86400);

      return `Guía actualizada: ${completed} canales consultados${failed ? `; ${failed} sin actualizar` : ''}. ${all.length - selected.length} ya estaban al día. La disponibilidad de programación depende del proveedor.`;
    } finally {
      this.guideProgress.running = false;
    }
  }
  guide(intent: AssistantIntent, hideAdult: boolean, page = 1, catchup = false) {
    const channels = new Map(
      this.sources(hideAdult).map((x) => {
        const { url, userAgent, referer, ...safe } = x;
        return [x.id, safe] as const;
      }),
    );
    const matchesProgramme = programmeMatcher(intent.query);
    const now = this.clock() / 1000;
    const timeFilter =
      intent.when === 'now'
        ? 'start<=? AND end>?'
        : intent.when === 'next'
          ? 'start>? AND start<=?'
          : 'end>? AND start<?';
    const bounds =
      intent.when === 'now'
        ? [now, now]
        : intent.when === 'next'
          ? [now, now + 86400]
          : [
              now - (intent.when === 'yesterday' ? 60 : 36) * 3600,
              now + (intent.when === 'tomorrow' ? 60 : 36) * 3600,
            ];
    const rows = this.db
      .prepare(
        `SELECT * FROM guide WHERE ${catchup ? 'archive=1 AND days>0 AND end<=? AND start>=? - days*86400 AND end-start<=43200' : timeFilter} ORDER BY start ${catchup ? 'DESC' : 'ASC'},channel LIMIT 50000`,
      )
      .all(...(catchup ? [now, now] : bounds)) as unknown as Programme[];
    const matches = rows.filter(
      (x) =>
        channels.has(x.channel) &&
        (!hideAdult || !adultLabel(x.title + ' ' + x.description)) &&
        (catchup || matchesWhen(x, intent.when, this.clock() / 1000)) &&
        matchesProgramme(x.title, x.description, channels.get(x.channel)!.name),
    );
    return {
      total: matches.length,
      cards: matches.slice((page - 1) * 5, page * 5).map((x) => {
        const now = this.clock() / 1000,
          current = x.start <= now && x.end > now;
        const archived =
          !!x.archive &&
          x.days > 0 &&
          x.end <= now &&
          x.start >= now - x.days * 86400 &&
          x.end - x.start <= 43200;
        const channel = channels.get(x.channel)!;
        const item: Channel = archived
          ? {
              ...channel,
              id: archiveId(channel.id, x.start, x.end),
              name: x.title,
              kind: 'vod',
              catchup: { channelId: channel.id, start: x.start, end: x.end, timezone: x.zone },
            }
          : channel;
        const format = new Intl.DateTimeFormat('es', {
          timeZone: x.zone,
          dateStyle: 'short',
          timeStyle: 'short',
        });
        return {
          playable: current || archived,
          item,
          detail:
            x.title +
            ' · ' +
            format.format(new Date(x.start * 1000)) +
            '–' +
            format.format(new Date(x.end * 1000)) +
            ' (' +
            x.zone +
            ')' +
            (archived
              ? ' · Archivo anunciado, se verifica al reproducir'
              : current
                ? ''
                : ' · Solo programación'),
        };
      }),
      updatedAt: this.status(hideAdult).updatedAt,
    };
  }
  // The account a title comes from; a series answers for it through its first episode.
  private account(item: LibraryItem, hideAdult: boolean) {
    const raw =
      item.itemType === 'series'
        ? this.catalog.page({ seriesId: item.id, hideAdult, limit: 1 }).items[0]
        : item;
    const privateItem = raw && this.catalog.get(raw.id);
    return privateItem ? providerSource(privateItem.url) : null;
  }
  /** Synopsis, data and pictures of one film or series, for its sheet. */
  async details(
    item: LibraryItem,
    hideAdult: boolean,
    signal: AbortSignal,
  ): Promise<TitleDetails | null> {
    const saved = this.sheets.get(item.id);
    if (saved && saved.updated > this.clock() - 86400000) return saved.details;
    const p = item.category === 'tv' ? null : this.account(item, hideAdult);
    if (!p) return null;
    const series = item.itemType === 'series';
    // The address of a film carries its number; a series is found by name in the provider's list.
    const row = series ? await this.metadata(item, hideAdult, signal) : null;
    const id = series ? row?.id : p.id;
    if (!id) return null;
    let info: Record<string, unknown>;
    try {
      const answer: any = await this.api(
        p,
        series ? 'get_series_info' : 'get_vod_info',
        { [series ? 'series_id' : 'vod_id']: id },
        signal,
      );
      info = answer?.info && !Array.isArray(answer.info) ? answer.info : {};
    } catch (error) {
      if (!row) throw error;
      signal.throwIfAborted();
      return titleDetails({ plot: row.plot, genre: row.genre }, p);
    }
    signal.throwIfAborted();
    const details = titleDetails(
      row ? { ...info, plot: info.plot || row.plot, genre: info.genre || row.genre } : info,
      p,
    );
    if (details && !details.rating) details.rating = row?.rating || null;
    this.sheets.set(item.id, { details, updated: this.clock() });
    if (this.sheets.size > 500) this.sheets.delete(this.sheets.keys().next().value!);
    return details;
  }
  async metadata(
    item: LibraryItem,
    hideAdult: boolean,
    signal: AbortSignal,
  ): Promise<Metadata | null> {
    if (item.category === 'tv') return null;
    const p = this.account(item, hideAdult);
    if (!p) return null;
    // Scope is account-specific through the catalogue fingerprint; no credentials enter the cache.
    const kind = item.category === 'series' ? 'series' : 'movies';
    const cacheId = createHash('sha256')
      .update(`${p.origin}:${p.username}:${p.password}:${kind}`)
      .digest('hex');
    const cachedAt = Number(
      this.db.prepare('SELECT value FROM state WHERE key=?').get(`meta:${cacheId}`)?.value || 0,
    );
    if (cachedAt < this.clock() - 86400000) {
      let loading = this.metadataLoads.get(cacheId);
      if (!loading) {
        loading = this.api(p, kind === 'series' ? 'get_series' : 'get_vod_streams', {}, signal);
        this.metadataLoads.set(cacheId, loading);
        void loading.finally(() => this.metadataLoads.delete(cacheId)).catch(() => {});
      }
      const data = await loading;
      if (!Array.isArray(data) || data.length > 100000)
        throw new Error('El proveedor no devolvió un catálogo de metadatos válido.');
      signal.throwIfAborted();
      const rows: Metadata[] = data
        .filter((x) => x && typeof x === 'object')
        .map((x) => ({
          id: String(x.series_id ?? x.stream_id ?? ''),
          name: clean(x.name, 200),
          rating: providerRating(x),
          plot: clean(x.plot, 1000),
          genre: clean(x.genre, 200),
          cover: picture(x.cover, p),
        }))
        .filter((x) => /^\d+$/.test(x.id));
      this.db.exec('BEGIN');
      try {
        this.db.prepare('DELETE FROM meta WHERE scope=? AND kind=?').run(cacheId, kind);
        const put = this.db.prepare(
          'INSERT OR REPLACE INTO meta (scope,kind,id,name,rating,plot,genre,updated,cover) VALUES(?,?,?,?,?,?,?,?,?)',
        );
        for (const r of rows)
          put.run(
            cacheId,
            kind,
            r.id,
            r.name,
            r.rating,
            r.plot,
            r.genre,
            this.clock(),
            r.cover ?? null,
          );
        this.db
          .prepare('INSERT OR REPLACE INTO state VALUES(?,?)')
          .run(`meta:${cacheId}`, String(this.clock()));
        this.db.exec('COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
    }
    return this.lookup(cacheId, kind, p, item);
  }
  /**
   * What is already saved of a title, whatever its age, without asking the provider. A card
   * can then be drawn with its final picture instead of changing it when the answer arrives.
   */
  cachedMetadata(item: LibraryItem, hideAdult: boolean): Metadata | null {
    if (item.category === 'tv') return null;
    const p = this.account(item, hideAdult);
    if (!p) return null;
    const kind = item.category === 'series' ? 'series' : 'movies';
    const cacheId = createHash('sha256')
      .update(`${p.origin}:${p.username}:${p.password}:${kind}`)
      .digest('hex');
    return this.lookup(cacheId, kind, p, item);
  }
  private lookup(
    cacheId: string,
    kind: 'series' | 'movies',
    p: { id: string },
    item: LibraryItem,
  ): Metadata | null {
    const at = Number(
      this.db.prepare('SELECT value FROM state WHERE key=?').get(`meta:${cacheId}`)?.value || 0,
    );
    if (!at) return null;
    let index = this.indexes.get(cacheId);
    if (index?.at !== at)
      index = this.index(
        cacheId,
        at,
        this.db
          .prepare('SELECT id,name,rating,plot,genre,cover FROM meta WHERE scope=? AND kind=?')
          .all(cacheId, kind) as unknown as Metadata[],
      );
    if (kind === 'movies') return index.byId.get(p.id) || null;
    const matches = index.byName.get(titleKey(item.name)) ?? [];
    if (matches.length > 1 && item.year) {
      const byYear = matches.filter(
        (x) => Number(/[\[(]((?:19|20)\d{2})[\])]/.exec(x.name)?.[1]) === item.year,
      );
      if (byYear.length === 1) return byYear[0];
    }
    return matches.length === 1 ? matches[0] : null;
  }
}
