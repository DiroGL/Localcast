import type {
  CatchupChannel,
  CatchupGuide,
  CatchupProgramme,
  PrivateChannel,
} from '../../../packages/shared/src/index.js';
import { archiveDate, archiveId } from '../../../packages/shared/src/catchup.js';

type Provider = { origin: string; username: string; password: string };
type Source = { channel: PrivateChannel; provider: Provider; streamId: string };
type Entry = Source & { days: number; timezone: string };
type Json = Record<string, unknown>;
const unavailable = () =>
  new Error(
    'No se pudo consultar el catch-up del proveedor. Comprueba la conexión y vuelve a intentarlo.',
  );

function source(channel: PrivateChannel): Source | null {
  try {
    const u = new URL(channel.url);
    const match = /^\/live\/([^/]+)\/([^/]+)\/(\d+)(?:\.(?:ts|m3u8))?$/.exec(u.pathname);
    if (!match || !['http:', 'https:'].includes(u.protocol)) return null;
    return {
      channel,
      provider: {
        origin: u.origin,
        username: decodeURIComponent(match[1]),
        password: decodeURIComponent(match[2]),
      },
      streamId: match[3],
    };
  } catch {
    return null;
  }
}
function publicChannel(entry: Entry): CatchupChannel {
  const { url: _url, userAgent: _agent, referer: _referer, ...channel } = entry.channel;
  return { ...channel, days: entry.days };
}
function text(value: unknown, limit: number) {
  if (typeof value !== 'string') return '';
  // Xtream normally base64-encodes EPG text; tolerate plain text too.
  if (value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(value), (c) => c.charCodeAt(0)));
    if (!/[\u0000-\u0008\u000e-\u001f\ufffd]/.test(decoded)) value = decoded;
  }
  return (value as string).replace(/<[^>]*>/g, '').slice(0, limit);
}
function timezone(value: unknown) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: String(value) }).format();
    return String(value);
  } catch {
    return 'UTC';
  }
}

export class CatchupService {
  private revision = 0;
  private cached = new Map<boolean, { expires: number; promise: Promise<Entry[]> }>();
  private guides = new Map<string, { expires: number; promise: Promise<Json[]> }>();
  constructor(
    private readonly sources: (hideAdult: boolean) => PrivateChannel[],
    private readonly request: typeof fetch = (input, init) => fetch(input, init),
    private readonly clock = Date.now,
  ) {}
  clear() {
    this.revision++;
    this.cached.clear();
    this.guides.clear();
  }

  private async api(provider: Provider, action?: string, streamId?: string): Promise<unknown> {
    const url = new URL('/player_api.php', provider.origin);
    url.searchParams.set('username', provider.username);
    url.searchParams.set('password', provider.password);
    if (action) url.searchParams.set('action', action);
    if (streamId) url.searchParams.set('stream_id', streamId);
    try {
      const response = await this.request(url, {
        signal: AbortSignal.timeout(15000),
        redirect: 'follow',
      });
      if (!response.ok || !response.body)
        throw new Error(
          `El proveedor rechazó la consulta de Catch up (HTTP ${response.status}). Comprueba acceso y permisos de la extensión.`,
        );
      const chunks: Uint8Array[] = [];
      let length = 0;
      const reader = response.body.getReader();
      try {
        while (true) {
          const next = await reader.read();
          if (next.done) break;
          const chunk = next.value;
          length += chunk.length;
          if (length > 32 * 1024 * 1024) throw unavailable();
          chunks.push(chunk);
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('El proveedor rechazó')) throw error;
      throw unavailable();
    }
  }
  private entries(hideAdult: boolean) {
    const cached = this.cached.get(hideAdult);
    if (cached && cached.expires > this.clock()) return cached.promise;
    const revision = this.revision;
    const promise = (async () => {
      const groups = new Map<string, Source[]>();
      for (const channel of this.sources(hideAdult)) {
        const parsed = source(channel);
        if (!parsed) continue;
        const key = JSON.stringify(parsed.provider);
        const group = groups.get(key) ?? [];
        group.push(parsed);
        groups.set(key, group);
      }
      const results = await Promise.allSettled(
        [...groups.values()].map(async (group) => {
          const provider = group[0].provider;
          const streams = await this.api(provider, 'get_live_streams');
          if (!Array.isArray(streams)) throw unavailable();
          const enabled = new Map(
            streams
              .filter((s) => Number(s.tv_archive) === 1 && Number(s.tv_archive_duration) > 0)
              .map((s) => [
                String(s.stream_id),
                Math.min(365, Math.floor(Number(s.tv_archive_duration))),
              ]),
          );
          if (!enabled.size) return [];
          const info = (await this.api(provider)) as { server_info?: { timezone?: string } };
          const zone = timezone(info.server_info?.timezone);
          return group
            .filter((s) => enabled.has(s.streamId))
            .map((s) => ({ ...s, days: enabled.get(s.streamId)!, timezone: zone }));
        }),
      );
      if (revision !== this.revision)
        throw new Error('La lista ha cambiado. Vuelve a abrir Catch up.');
      if (results.length && results.every((r) => r.status === 'rejected'))
        throw results[0].reason instanceof Error ? results[0].reason : unavailable();
      return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
    })();
    this.cached.set(hideAdult, { expires: this.clock() + 300000, promise });
    void promise.catch(() => {
      if (this.cached.get(hideAdult)?.promise === promise) this.cached.delete(hideAdult);
    });
    return promise;
  }
  async channels(hideAdult: boolean) {
    return (await this.entries(hideAdult)).map(publicChannel);
  }
  private async entry(id: string, hideAdult: boolean) {
    const entry = (await this.entries(hideAdult)).find((e) => e.channel.id === id);
    if (!entry) throw new Error('Este canal ya no está disponible en Catch up.');
    return entry;
  }
  private async listings(entry: Entry): Promise<Json[]> {
    const key = entry.channel.id;
    const cached = this.guides.get(key);
    if (cached && cached.expires > this.clock()) return cached.promise;
    const promise = (async () => {
      const data = (await this.api(entry.provider, 'get_simple_data_table', entry.streamId)) as {
        epg_listings?: Json[];
      };
      if (!Array.isArray(data.epg_listings))
        throw new Error(
          'El proveedor no ofrece guía para este canal. Puedes elegir una hora manualmente.',
        );
      return data.epg_listings;
    })();
    if (this.guides.size >= 200) this.guides.delete(this.guides.keys().next().value!);
    this.guides.set(key, { expires: this.clock() + 60000, promise });
    void promise.catch(() => {
      if (this.guides.get(key)?.promise === promise) this.guides.delete(key);
    });
    return promise;
  }
  private validRange(entry: Entry, start: number, end: number) {
    const now = Math.floor(this.clock() / 1000);
    if (
      ![start, end].every(Number.isSafeInteger) ||
      start < now - entry.days * 86400 ||
      end > now ||
      end <= start ||
      end - start > 12 * 3600
    )
      throw new Error(
        'Elige un intervalo ya emitido dentro de los días disponibles, de hasta 12 horas.',
      );
  }
  private programme(
    entry: Entry,
    start: number,
    end: number,
    name: string,
    description = '',
  ): CatchupProgramme {
    const { days: _days, ...channel } = publicChannel(entry);
    return {
      ...channel,
      id: archiveId(channel.id, start, end),
      name,
      group: channel.name,
      kind: 'vod',
      favorite: false,
      catchup: { channelId: channel.id, start, end, timezone: entry.timezone },
      description,
    };
  }
  async guide(id: string, hideAdult: boolean): Promise<CatchupGuide> {
    const entry = await this.entry(id, hideAdult);
    const listings = await this.listings(entry);
    const programmes: CatchupProgramme[] = [];
    const ids = new Set<string>();
    for (const item of listings) {
      const start = Number(item.start_timestamp),
        end = Number(item.stop_timestamp ?? item.end_timestamp);
      try {
        this.validRange(entry, start, end);
      } catch {
        continue;
      }
      if (item.has_archive !== undefined && Number(item.has_archive) !== 1) continue;
      const programme = this.programme(
        entry,
        start,
        end,
        text(item.title, 240) || 'Programa sin título',
        text(item.description, 2000),
      );
      if (!ids.has(programme.id)) {
        programmes.push(programme);
        ids.add(programme.id);
      }
    }
    return {
      channel: publicChannel(entry),
      programmes: programmes.sort((a, b) => b.catchup.start - a.catchup.start),
      timezone: entry.timezone,
      now: Math.floor(this.clock() / 1000),
    };
  }
  async resolve(id: string, hideAdult: boolean): Promise<PrivateChannel> {
    const match = /^catchup:([a-f0-9]{24}):(\d{1,12}):(\d{1,12})$/.exec(id);
    if (!match) throw new Error('Selección de Catch up no válida.');
    const entry = await this.entry(match[1], hideAdult);
    const start = Number(match[2]),
      end = Number(match[3]);
    this.validRange(entry, start, end);
    let name = `${entry.channel.name} · ${new Date(start * 1000).toLocaleString('es-ES', { timeZone: entry.timezone })}`;
    // A missing EPG must not prevent manual playback.
    try {
      const listing = (await this.listings(entry)).find(
        (p) =>
          Number(p.start_timestamp) === start &&
          Number(p.stop_timestamp ?? p.end_timestamp) === end,
      );
      if (listing) name = text(listing.title, 240) || name;
    } catch {}
    const provider = entry.provider;
    const url = new URL(
      `/timeshift/${encodeURIComponent(provider.username)}/${encodeURIComponent(provider.password)}/${Math.ceil((end - Math.floor(start / 60) * 60) / 60)}/${archiveDate(start, entry.timezone)}/${entry.streamId}.ts`,
      provider.origin,
    );
    return {
      ...this.programme(entry, start, end, name),
      url: url.href,
      ...(entry.channel.userAgent ? { userAgent: entry.channel.userAgent } : {}),
      ...(entry.channel.referer ? { referer: entry.channel.referer } : {}),
    };
  }
}
