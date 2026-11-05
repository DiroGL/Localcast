import {
  classify,
  episodeMetadata,
  safeLogo,
  sortKey,
} from '../../../packages/catalog/src/metadata-core.js';
import type { SourceMode } from '../../../packages/shared/src/index.js';
import type { Entry } from './types.js';
export const MAX_PLAYLIST_BYTES = 512 * 1024 * 1024;
export async function sha(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 24);
}
export function inferKind(value: string, group: string): SourceMode {
  const path = new URL(value).pathname.toLowerCase();
  if (
    /\.(mkv|mp4|avi|m4v|mov|webm)$/.test(path) ||
    /\/(movie|series)\//.test(path) ||
    /^(pel[ií]culas|series)\b/i.test(group)
  )
    return 'vod';
  if (/\.ts$/.test(path) || /\/live\//.test(path)) return 'live';
  return 'auto';
}
export async function* lines(
  stream: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  limit = MAX_PLAYLIST_BYTES,
): AsyncGenerator<string> {
  const reader = stream.getReader(),
    decoder = new TextDecoder();
  let pending = '',
    bytes = 0;
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > limit) throw new Error('La lista supera el límite de 512 MB.');
      pending += decoder.decode(chunk.value, { stream: true });
      let boundary: number;
      while ((boundary = pending.indexOf('\n')) >= 0) {
        yield pending.slice(0, boundary).replace(/\r$/, '');
        pending = pending.slice(boundary + 1);
      }
      if (pending.length > 1024 * 1024)
        throw new Error('Una línea de la lista es demasiado larga.');
    }
    pending += decoder.decode();
    if (pending) yield pending;
  } finally {
    signal.removeEventListener('abort', cancel);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export async function* parseM3u(
  input: AsyncIterable<string>,
  generation: string,
  onHeader?: (epg: string) => void,
): AsyncGenerator<Entry | null> {
  let pending: {
    name: string;
    group: string;
    logo: string | null;
    tvgId?: string;
    userAgent?: string;
    referer?: string;
  } | null = null;
  let inherited = 'Sin grupo',
    order = 0;
  const duplicates = new Map<string, number>(),
    seriesHashes = new Map<string, string>();
  for await (const raw of input) {
    const line = raw.replace(/^\uFEFF/, '').trim();
    if (!line) continue;
    if (line.startsWith('#EXTM3U')) {
      const epg = /(?:x-tvg-url|url-tvg)="([^"]+)"/i.exec(line)?.[1];
      if (epg) onHeader?.(epg.split(',')[0]);
    } else if (line.startsWith('#EXTINF:')) {
      if (pending) yield null;
      const header = line.match(/^#EXTINF:(?:(?:[^",]|"[^"]*")*),/);
      const attrs: Record<string, string> = {};
      for (const match of (header?.[0] ?? line).matchAll(/([\w-]+)="([^"]*)"/g))
        attrs[match[1].toLowerCase()] = match[2];
      pending = {
        name: (header ? line.slice(header[0].length).trim() : attrs['tvg-name']) || 'Sin nombre',
        group: attrs['group-title'] || inherited,
        logo: safeLogo(attrs['tvg-logo']),
        tvgId: attrs['tvg-id'],
      };
    } else if (line.startsWith('#EXTGRP:')) {
      inherited = line.slice(8).trim() || 'Sin grupo';
      if (pending) pending.group = inherited;
    } else if (pending && line.startsWith('#EXTVLCOPT:http-user-agent='))
      pending.userAgent = line.slice(27);
    else if (pending && line.startsWith('#EXTVLCOPT:http-referrer='))
      pending.referer = line.slice(25);
    else if (!line.startsWith('#')) {
      if (!pending) {
        yield null;
        continue;
      }
      try {
        const url = new URL(line);
        if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
        const base = `${line}\0${pending.name}\0${pending.group}`;
        const duplicateKey = await sha(base),
          occurrence = duplicates.get(duplicateKey) ?? 0;
        duplicates.set(duplicateKey, occurrence + 1);
        const id = await sha(`${base}\0${occurrence}`),
          kind = inferKind(line, pending.group);
        const category = classify(pending.name, pending.group, line, kind),
          episode = episodeMetadata(pending.name);
        const seriesName = category === 'series' ? episode.title : null;
        let seriesId: string | null = null;
        if (seriesName) {
          const normalized = seriesName
            .normalize('NFKC')
            .replace(/\s+/g, ' ')
            .toLocaleLowerCase('es');
          seriesId = seriesHashes.get(normalized) ?? (await sha(normalized));
          seriesHashes.set(normalized, seriesId);
        }
        const year =
          Number(
            /\(((?:19|20)\d{2})\)/.exec(seriesName ?? pending.name)?.[1] ??
              (seriesName ?? pending.name).match(/\b(?:19|20)\d{2}\b/g)?.at(-1),
          ) || null;
        yield {
          ...pending,
          id,
          url: line,
          kind,
          category,
          favorite: false,
          seriesName,
          seriesId,
          season: seriesName ? episode.season : null,
          episode: seriesName ? episode.episode : null,
          episodeTitle: seriesName ? episode.episodeTitle : null,
          year,
          generation,
          order: order++,
          sortName: sortKey(pending.name),
          yearSort: -(year ?? 0),
        };
      } catch {
        yield null;
      }
      pending = null;
    }
  }
  if (pending) yield null;
}
export const isAdult = (name: string, group: string) =>
  /(?:\+18|18\+|\bxxx\b|adult[oa]s?|porn)/i.test(name + ' ' + group);
