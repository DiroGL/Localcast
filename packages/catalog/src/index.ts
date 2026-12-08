import { expandSearch } from './search-relations.js';
import { cleanContentTitle, titleIdentity } from '../../shared/src/content-title.js';
import { DatabaseSync } from 'node:sqlite';
import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { parsePlaylist } from './m3u.js';
import { sortKey } from './metadata.js';
import type {
  CatalogPage,
  CatalogStats,
  Channel,
  Group,
  PrivateChannel,
  Category,
  CatalogSort,
  LibraryPage,
  LibraryItem,
  SeriesDetail,
} from '../../shared/src/index.js';

export const LIBRARY_VERSION = '2';
// Change it whenever adultLabel does, so stored rows are classified again.
const ADULT_RULES = '1';
export interface CatalogQuery {
  exactTitle?: string;
  searchExpression?: string;
  inferredCategory?: Category;
  combineFilters?: boolean;
  year?: number;
  hideAdult?: boolean;
  query?: string;
  group?: string;
  category?: Category;
  favorites?: boolean;
  seriesId?: string;
  season?: number;
  page?: number;
  limit?: number;
  sort?: CatalogSort;
}
const ORDER: Record<CatalogSort, string> = {
  'name-asc': 'sort_name ASC,id ASC',
  'name-desc': 'sort_name DESC,id DESC',
  source: 'source_order ASC,id ASC',
  recent: 'source_order DESC,id DESC',
  year: 'year DESC,sort_name ASC,id ASC',
};
const PROJECTION = `c.id,c.name,c.group_name AS 'group',c.kind,c.logo,c.category,c.series_id AS seriesId,c.series_name AS seriesName,c.season,c.episode,c.episode_title AS episodeTitle,c.release_year AS year,(f.id IS NOT NULL) AS favorite`;
const FAVORITE_JOIN = 'LEFT JOIN favorites f ON COALESCE(c.series_id,c.id)=f.id';
// Use explicit playlist labels, rather than guessing from URLs or age numbers alone.
export function adultLabel(value: string): boolean {
  const normalized = value.normalize('NFKD').replace(/\p{M}/gu, '');
  return /\+\s*18\b|\b18\s*\+|(?:^|[^\p{L}\p{N}])(?:xxx|adult(?:os?|as?|s)?|porn(?:o|ografia|ography|ographic)?|erotic[oa]s?)(?=$|[^\p{L}\p{N}])/iu.test(
    normalized,
  );
}
// Classified once, when a row is stored: asking for it on every read made each section wait.
const VISIBLE = 'c.adult=0';
// Whether a row of `series s` has something to show, looked up in its own episodes.
const hasEpisodes = (hideAdult?: boolean) =>
  `EXISTS (SELECT 1 FROM channels c WHERE c.series_id=s.id AND ${hideAdult ? VISIBLE : '1'})`;
function paging(options: CatalogQuery) {
  const limit = Number.isFinite(options.limit)
    ? Math.min(100, Math.max(1, Math.floor(options.limit!)))
    : 36;
  const page = Number.isFinite(options.page)
    ? Math.min(1_000_000, Math.max(1, Math.floor(options.page!)))
    : 1;
  return { limit, page, offset: (page - 1) * limit };
}
function filter(options: CatalogQuery) {
  const where: string[] = [],
    args: (string | number)[] = [];
  if (options.hideAdult) where.push(VISIBLE);
  if (options.exactTitle) {
    where.push('title_identity(COALESCE(c.series_name,c.name))=?');
    args.push(titleIdentity(options.exactTitle));
  }
  const query = (options.query ?? '').trim().slice(0, 200);
  if (query) {
    const tokens =
      query
        .normalize('NFKC')
        .match(/[\p{L}\p{N}]+/gu)
        ?.slice(0, 12) ?? [];
    if (options.searchExpression !== undefined) {
      if (options.searchExpression) {
        where.push('c.rowid IN (SELECT rowid FROM channels_fts WHERE channels_fts MATCH ?)');
        args.push(options.searchExpression);
      }
      if (options.inferredCategory) {
        where.push('c.category=?');
        args.push(options.inferredCategory);
      }
    } else if (tokens.length) {
      where.push('c.rowid IN (SELECT rowid FROM channels_fts WHERE channels_fts MATCH ?)');
      args.push(tokens.map((t) => `"${t}"*`).join(' AND '));
    } else where.push('0');
    // Search is deliberately global, even when the caller sends a folder,
    // category, series, season or favorites filter.
  }
  if (!query || options.combineFilters) {
    if (Number.isInteger(options.year)) {
      where.push('c.release_year=?');
      args.push(options.year!);
    }
    if (options.group && !options.seriesId) {
      where.push('c.group_name=?');
      args.push(options.group);
    }
    if (options.category && ['tv', 'series', 'movies'].includes(options.category)) {
      where.push('c.category=?');
      args.push(options.category);
    }
    if (options.favorites) where.push('f.id IS NOT NULL');
    if (options.seriesId) {
      where.push('c.series_id=?');
      args.push(options.seriesId);
    }
    if (Number.isInteger(options.season)) {
      where.push('COALESCE(c.season,-1)=?');
      args.push(options.season!);
    }
  }
  return { where: where.length ? where.join(' AND ') : '1', args, globalSearch: Boolean(query) };
}
function order(value: unknown) {
  return typeof value === 'string' && Object.hasOwn(ORDER, value)
    ? ORDER[value as CatalogSort]
    : ORDER['name-asc'];
}

export class Catalog {
  readonly db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.function('title_identity', { deterministic: true }, (value) =>
      titleIdentity(String(value)),
    );
    this.db.function('is_adult', { deterministic: true }, (name, group) =>
      Number(adultLabel(String(name)) || adultLabel(String(group))),
    );
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=10000;
      CREATE TABLE IF NOT EXISTS channels (id TEXT PRIMARY KEY, name TEXT NOT NULL, group_name TEXT NOT NULL, url TEXT NOT NULL, kind TEXT NOT NULL, user_agent TEXT, referer TEXT);
      CREATE VIRTUAL TABLE IF NOT EXISTS channels_vocab USING fts5vocab(channels_fts,'row');
      CREATE VIRTUAL TABLE IF NOT EXISTS channels_vocab_instances USING fts5vocab(channels_fts,'instance');
      CREATE TABLE IF NOT EXISTS favorites (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS channels_fts USING fts5(name, group_name, content='channels', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2');
    `);
    const columns = new Set(
      this.db
        .prepare('PRAGMA table_info(channels)')
        .all()
        .map((row) => row.name),
    );
    const additions: Record<string, string> = {
      logo: 'TEXT',
      category: "TEXT NOT NULL DEFAULT 'tv'",
      series_id: 'TEXT',
      series_name: 'TEXT',
      season: 'INTEGER',
      episode: 'INTEGER',
      episode_title: 'TEXT',
      release_year: 'INTEGER',
      source_order: 'INTEGER NOT NULL DEFAULT 0',
      sort_name: "TEXT NOT NULL DEFAULT ''",
      adult: 'INTEGER',
    };
    for (const [name, type] of Object.entries(additions))
      if (!columns.has(name)) this.db.exec(`ALTER TABLE channels ADD COLUMN ${name} ${type}`);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS channels_group ON channels(group_name,name);
      CREATE INDEX IF NOT EXISTS channels_category_sort ON channels(category,sort_name,id);
      CREATE INDEX IF NOT EXISTS channels_series_episode ON channels(series_id,season,episode);
      CREATE INDEX IF NOT EXISTS channels_sections ON channels(category,group_name,adult,series_id,id);
      CREATE INDEX IF NOT EXISTS channels_seasons ON channels(series_id,season,adult);
      CREATE TABLE IF NOT EXISTS series (id TEXT PRIMARY KEY,name TEXT NOT NULL,group_name TEXT NOT NULL,logo TEXT,release_year INTEGER,sort_name TEXT NOT NULL,source_order INTEGER NOT NULL,episode_count INTEGER NOT NULL,season_count INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS series_sort ON series(sort_name,id);
    `);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.migrateSeriesFavorites();
      this.classifyAdult();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  private migrateSeriesFavorites() {
    this.db.exec(`
      INSERT OR IGNORE INTO favorites(id) SELECT DISTINCT c.series_id FROM channels c JOIN favorites f ON c.id=f.id WHERE c.series_id IS NOT NULL;
      DELETE FROM favorites WHERE id IN (SELECT id FROM channels WHERE series_id IS NOT NULL);
    `);
  }
  private classifyAdult() {
    const outdated = this.getMeta('adultRules') !== ADULT_RULES;
    this.db.exec(
      `UPDATE channels SET adult=is_adult(name,group_name) WHERE ${outdated ? '1' : 'adult IS NULL'}`,
    );
    if (outdated)
      this.db
        .prepare("INSERT OR REPLACE INTO metadata(key,value) VALUES('adultRules',?)")
        .run(ADULT_RULES);
  }
  close() {
    this.db.close();
  }
  getMeta(key: string) {
    return (
      (
        this.db.prepare('SELECT value FROM metadata WHERE key=?').get(key) as
          { value: string } | undefined
      )?.value ?? null
    );
  }
  stats(hideAdult = false): CatalogStats {
    const visible = hideAdult ? VISIBLE : '1';
    const counts = Object.fromEntries(
      this.db
        .prepare(`SELECT category,count(*) AS n FROM channels c WHERE ${visible} GROUP BY category`)
        .all()
        .map((row) => [String(row.category), Number(row.n)]),
    );
    const seriesCount = Number(
      this.db.prepare(`SELECT count(*) AS n FROM series s WHERE ${hasEpisodes(hideAdult)}`).get()!
        .n,
    );
    return {
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      groups: Number(
        (
          this.db
            .prepare(`SELECT count(DISTINCT c.group_name) AS n FROM channels c WHERE ${visible}`)
            .get() as {
            n: number;
          }
        ).n,
      ),
      // Starting from the few favourites, instead of looking for them among every entry.
      favorites: Number(
        this.db
          .prepare(
            `SELECT count(*) AS n FROM favorites f WHERE
              EXISTS (SELECT 1 FROM channels c WHERE c.id=f.id AND c.series_id IS NULL AND ${visible})
              OR EXISTS (SELECT 1 FROM channels c WHERE c.series_id=f.id AND ${visible})`,
          )
          .get()!.n,
      ),
      importedAt: this.getMeta('importedAt'),
      source: this.getMeta('source'),
      invalid: Number(this.getMeta('invalid') ?? 0),
      categories: { tv: counts.tv ?? 0, movies: counts.movies ?? 0, series: seriesCount },
      episodes: counts.series ?? 0,
    };
  }
  groups(hideAdult = false): Group[] {
    return this.db
      .prepare(
        `SELECT group_name AS name,category,count(DISTINCT CASE WHEN category='series' THEN series_id ELSE id END) AS count FROM channels c WHERE ${hideAdult ? VISIBLE : '1'} GROUP BY category,group_name ORDER BY category,group_name COLLATE NOCASE`,
      )
      .all() as unknown as Group[];
  }
  page(options: CatalogQuery): CatalogPage {
    const { limit, page, offset } = paging(options),
      match = filter(options);
    const from = `FROM channels c ${FAVORITE_JOIN} WHERE ${match.where}`;
    const total = Number(
      (this.db.prepare(`SELECT count(*) AS n ${from}`).get(...match.args) as { n: number }).n,
    );
    const sorting =
      options.seriesId && !match.globalSearch && !['source', 'recent'].includes(options.sort ?? '')
        ? `COALESCE(c.episode,${options.sort === 'name-desc' ? '-1' : '2147483647'}) ${options.sort === 'name-desc' ? 'DESC' : 'ASC'},c.source_order ASC,c.id ASC`
        : order(options.sort)
            .replace(/\byear\b/g, 'c.release_year')
            .replace(/\b(sort_name|source_order|id)\b/g, 'c.$1');
    const items = this.db
      .prepare(`SELECT ${PROJECTION} ${from} ORDER BY ${sorting} LIMIT ? OFFSET ?`)
      .all(...match.args, limit, offset);
    return {
      items: items.map((row) => ({
        ...row,
        favorite: Boolean(row.favorite),
      })) as unknown as Channel[],
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    };
  }
  library(options: CatalogQuery): LibraryPage {
    if (options.query) options = { ...options, query: cleanContentTitle(options.query) };
    const { limit, page, offset } = paging(options);
    const expansion = options.query?.trim()
      ? expandSearch(options.query, (prefix) =>
          this.db
            .prepare(
              options.hideAdult
                ? `SELECT v.term,count(DISTINCT v.doc) AS frequency FROM channels_vocab_instances v JOIN channels c ON c.rowid=v.doc WHERE v.term>=? AND v.term<? AND ${VISIBLE} GROUP BY v.term ORDER BY frequency DESC LIMIT 1200`
                : 'SELECT term FROM channels_vocab WHERE term>=? AND term<? ORDER BY doc DESC LIMIT 1200',
            )
            .all(prefix, prefix + '\uffff')
            .map((x) => String(x.term)),
        )
      : null;
    const branches: string[] = [],
      args: (string | number)[] = [];
    const add = (input: CatalogQuery, rank: number) => {
      const match = filter(input);
      const category = match.globalSearch && !input.combineFilters ? undefined : input.category;
      if (category !== 'series') {
        branches.push(
          `SELECT 'channel' AS itemType,${PROJECTION},c.sort_name,c.source_order,0 AS episodeCount,0 AS seasonCount,${rank} AS search_rank FROM channels c ${FAVORITE_JOIN} WHERE ${match.where} AND c.category<>'series'`,
        );
        args.push(...match.args);
      }
      if (!category || category === 'series') {
        // Only a search or a filter on episodes needs to go through all of them.
        const everySeries =
          !match.globalSearch &&
          !input.group &&
          !input.favorites &&
          !input.seriesId &&
          !input.exactTitle &&
          !Number.isInteger(input.year) &&
          !Number.isInteger(input.season);
        const wanted = everySeries
          ? hasEpisodes(input.hideAdult)
          : `s.id IN(SELECT c.series_id FROM channels c ${FAVORITE_JOIN} WHERE ${match.where} AND c.category='series')`;
        branches.push(
          `SELECT 'series' AS itemType,s.id,s.name,s.group_name AS 'group','vod' AS kind,s.logo,'series' AS category,s.id AS seriesId,s.name AS seriesName,NULL AS season,NULL AS episode,NULL AS episodeTitle,s.release_year AS year,(sf.id IS NOT NULL) AS favorite,s.sort_name,s.source_order,s.episode_count AS episodeCount,s.season_count AS seasonCount,${rank} AS search_rank FROM series s LEFT JOIN favorites sf ON s.id=sf.id WHERE ${wanted}`,
        );
        if (!everySeries) args.push(...match.args);
      }
    };
    add(options, 0);
    if (expansion)
      add(
        {
          ...options,
          searchExpression: expansion.expression,
          inferredCategory: expansion.category,
        },
        1,
      );
    const union = expansion
      ? `SELECT *,min(search_rank) AS _rank FROM (${branches.join(' UNION ALL ')}) GROUP BY itemType,id`
      : `SELECT *,search_rank AS _rank FROM (${branches.join(' UNION ALL ')})`;
    const counts = this.db
      .prepare(`SELECT count(*) AS total,coalesce(sum(_rank=0),0) AS direct FROM (${union})`)
      .get(...args)!;
    const total = Number(counts.total);
    const rows = this.db
      .prepare(`SELECT * FROM (${union}) ORDER BY _rank,${order(options.sort)} LIMIT ? OFFSET ?`)
      .all(...args, limit, offset);
    const items = rows.map((row) => {
      const { sort_name, source_order, search_rank, _rank, ...safe } = row;
      return { ...safe, favorite: Boolean(row.favorite) };
    }) as unknown as LibraryItem[];
    return {
      items,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      globalSearch: Boolean(options.query?.trim()),
      ...(expansion && total > Number(counts.direct)
        ? {
            localSearch: {
              direct: Number(counts.direct),
              related: total - Number(counts.direct),
              terms: expansion.terms,
            },
          }
        : {}),
    };
  }
  series(id: string, hideAdult = false): SeriesDetail | null {
    const row = this.db
      .prepare(
        `SELECT 'series' AS itemType,s.id,s.name,s.group_name AS 'group','series' AS category,s.logo,s.release_year AS year,s.episode_count AS episodeCount,s.season_count AS seasonCount,(f.id IS NOT NULL) AS favorite FROM series s LEFT JOIN favorites f ON s.id=f.id WHERE s.id=? AND ${hasEpisodes(hideAdult)}`,
      )
      .get(id);
    if (!row) return null;
    const seasons = this.db
      .prepare(
        `SELECT COALESCE(season,-1) AS number,count(*) AS count FROM channels c WHERE series_id=? AND ${hideAdult ? VISIBLE : '1'} GROUP BY COALESCE(season,-1) ORDER BY (COALESCE(season,-1)=-1),number`,
      )
      .all(id);
    return {
      ...row,
      favorite: Boolean(row.favorite),
      episodeCount: seasons.reduce((count, season) => count + Number(season.count), 0),
      seasonCount: seasons.length,
      seasons: seasons.map((season) => ({
        number: Number(season.number),
        count: Number(season.count),
      })),
    } as unknown as SeriesDetail;
  }
  get(id: string): PrivateChannel | null {
    const row = this.db
      .prepare(
        `SELECT ${PROJECTION},c.url,c.user_agent AS userAgent,c.referer FROM channels c ${FAVORITE_JOIN} WHERE c.id=?`,
      )
      .get(id);
    return row ? ({ ...row, favorite: Boolean(row.favorite) } as unknown as PrivateChannel) : null;
  }
  liveSources(hideAdult = false): PrivateChannel[] {
    return this.db
      .prepare(
        `SELECT ${PROJECTION},c.url,c.user_agent AS userAgent,c.referer FROM channels c ${FAVORITE_JOIN} WHERE c.category='tv' AND ${hideAdult ? VISIBLE : '1'} ORDER BY c.source_order,c.id`,
      )
      .all()
      .map((row) => ({ ...row, favorite: Boolean(row.favorite) })) as unknown as PrivateChannel[];
  }
  favorite(id: string, value: boolean) {
    const channel = this.get(id);
    if (!channel && !this.series(id)) throw new Error('Contenido no encontrado.');
    id = channel?.seriesId ?? id;
    if (value) this.db.prepare('INSERT OR IGNORE INTO favorites(id) VALUES(?)').run(id);
    else this.db.prepare('DELETE FROM favorites WHERE id=?').run(id);
  }
  async import(path: string): Promise<CatalogStats> {
    const file = await stat(path);
    if (!file.isFile() || file.size > 512 * 1024 * 1024)
      throw new Error('La lista no es un archivo válido o supera 512 MB.');
    let valid = 0,
      invalid = 0;
    this.db.exec('BEGIN IMMEDIATE; CREATE TEMP TABLE stage AS SELECT * FROM channels WHERE 0;');
    const insert = this.db.prepare(
      'INSERT INTO stage(id,name,group_name,url,kind,user_agent,referer,logo,category,series_id,series_name,season,episode,episode_title,release_year,source_order,sort_name,adult) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    );
    try {
      for await (const entry of parsePlaylist(path)) {
        if (!entry) {
          invalid++;
          continue;
        }
        insert.run(
          entry.id,
          entry.name,
          entry.group,
          entry.url,
          entry.kind,
          entry.userAgent ?? null,
          entry.referer ?? null,
          entry.logo ?? null,
          entry.category ?? 'tv',
          entry.seriesId ?? null,
          entry.seriesName ?? null,
          entry.season ?? null,
          entry.episode ?? null,
          entry.episodeTitle ?? null,
          entry.year ?? null,
          valid,
          sortKey(entry.name),
          Number(adultLabel(entry.name) || adultLabel(entry.group)),
        );
        valid++;
      }
      if (!valid)
        throw new Error(
          'La lista no contiene entradas HTTP/HTTPS válidas. Se conserva el catálogo anterior.',
        );
      // Only changed rows enter the merge; unchanged rowids and search entries survive.
      const columns = [
        'id',
        'name',
        'group_name',
        'url',
        'kind',
        'user_agent',
        'referer',
        'logo',
        'category',
        'series_id',
        'series_name',
        'season',
        'episode',
        'episode_title',
        'release_year',
        'source_order',
        'sort_name',
        'adult',
      ];
      this.db.exec('CREATE INDEX stage_id ON stage(id)');
      const differences = columns
        .slice(1)
        .map((c) => `channels.${c} IS NOT stage.${c}`)
        .join(' OR ');
      this.db
        .exec(`CREATE TEMP TABLE delta AS SELECT stage.* FROM stage LEFT JOIN channels ON channels.id=stage.id
        WHERE channels.id IS NULL OR ${differences};
        INSERT INTO channels_fts(channels_fts,rowid,name,group_name)
          SELECT 'delete',rowid,name,group_name FROM channels
          WHERE id IN (SELECT id FROM delta) OR id NOT IN (SELECT id FROM stage);
        DELETE FROM channels WHERE id NOT IN (SELECT id FROM stage);
        INSERT INTO channels SELECT * FROM delta WHERE 1 ON CONFLICT(id) DO UPDATE SET
          ${columns
            .slice(1)
            .map((c) => `${c}=excluded.${c}`)
            .join(',')};
        INSERT INTO channels_fts(rowid,name,group_name)
          SELECT rowid,name,group_name FROM channels WHERE id IN (SELECT id FROM delta);
        DROP TABLE delta; DROP TABLE stage;
        CREATE TEMP TABLE stage_series AS
          SELECT series_id AS id,min(series_name) AS name,min(group_name) AS group_name,
          max(NULLIF(logo,'')) AS logo,max(release_year) AS release_year,min(sort_name) AS sort_name,
          min(source_order) AS source_order,count(*) AS episode_count,
          count(DISTINCT COALESCE(season,-1)) AS season_count
          FROM channels WHERE category='series' GROUP BY series_id;`);
      const updateSeriesSort = this.db.prepare('UPDATE stage_series SET sort_name=? WHERE id=?');
      for (const row of this.db.prepare('SELECT id,name FROM stage_series').all())
        updateSeriesSort.run(sortKey(String(row.name)), String(row.id));
      const fields = [
        'name',
        'group_name',
        'logo',
        'release_year',
        'sort_name',
        'source_order',
        'episode_count',
        'season_count',
      ];
      this.db.exec(`DELETE FROM series WHERE id NOT IN (SELECT id FROM stage_series);
        INSERT INTO series SELECT * FROM stage_series WHERE 1 ON CONFLICT(id) DO UPDATE SET
          ${fields.map((c) => `${c}=excluded.${c}`).join(',')}
          WHERE ${fields.map((c) => `series.${c} IS NOT excluded.${c}`).join(' OR ')};
        DROP TABLE stage_series;`);
      this.migrateSeriesFavorites();
      const put = this.db.prepare('INSERT OR REPLACE INTO metadata(key,value) VALUES(?,?)');
      for (const [key, value] of Object.entries({
        importedAt: new Date().toISOString(),
        source: basename(path),
        invalid: String(invalid),
        fingerprint: `${file.size}:${file.mtimeMs}`,
        libraryVersion: LIBRARY_VERSION,
      }))
        put.run(key, value);
      this.db.exec('COMMIT;');
    } catch (error) {
      this.db.exec(
        'ROLLBACK; DROP TABLE IF EXISTS stage; DROP TABLE IF EXISTS delta; DROP TABLE IF EXISTS stage_series;',
      );
      throw error;
    }
    return this.stats();
  }
}
