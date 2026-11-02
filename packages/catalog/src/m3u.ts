import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import type { PrivateChannel, SourceMode } from '../../shared/src/index.js';
import { safeLogo, entryMetadata } from './metadata.js';

export function inferKind(url: string, group = ''): SourceMode {
  try {
    const path = new URL(url).pathname.toLowerCase();
    if (/\.(mkv|mp4|avi|m4v|mov|webm)$/.test(path)) return 'vod';
    if (/\/(movie|series)\//i.test(path) || /^(pel[ií]culas|series)\b/i.test(group)) return 'vod';
    if (/\.ts$/.test(path) || /\/live\//i.test(path)) return 'live';
  } catch {
    /* An invalid URL is rejected by the importer. */
  }
  return 'auto';
}

export async function* parsePlaylist(path: string): AsyncGenerator<PrivateChannel | null> {
  const input = createReadStream(path, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  let pending: {
    name: string;
    group: string;
    logo: string | null;
    userAgent?: string;
    referer?: string;
  } | null = null;
  let inheritedGroup = 'Sin grupo';
  const duplicates = new Map<string, number>();
  try {
    for await (const raw of lines) {
      const line = raw.replace(/^\uFEFF/, '').trim();
      if (!line) continue;
      if (line.startsWith('#EXTINF:')) {
        if (pending) yield null;
        const attrs: Record<string, string> = {};
        const header = line.match(/^#EXTINF:(?:(?:[^",]|"[^"]*")*),/);
        const prefix = header?.[0] ?? line;
        for (const match of prefix.matchAll(/([\w-]+)="([^"]*)"/g))
          attrs[match[1].toLowerCase()] = match[2];
        const name = header ? line.slice(header[0].length).trim() : (attrs['tvg-name'] ?? '');
        pending = {
          name: name || attrs['tvg-name'] || 'Sin nombre',
          group: attrs['group-title'] || inheritedGroup,
          logo: safeLogo(attrs['tvg-logo']),
        };
      } else if (line.startsWith('#EXTGRP:')) {
        inheritedGroup = line.slice(8).trim() || 'Sin grupo';
        if (pending) pending.group = inheritedGroup;
      } else if (pending && line.startsWith('#EXTVLCOPT:http-user-agent=')) {
        pending.userAgent = line.slice('#EXTVLCOPT:http-user-agent='.length).replace(/[\r\n]/g, '');
      } else if (pending && line.startsWith('#EXTVLCOPT:http-referrer=')) {
        pending.referer = line.slice('#EXTVLCOPT:http-referrer='.length).replace(/[\r\n]/g, '');
      } else if (!line.startsWith('#')) {
        if (!pending) {
          yield null;
          continue;
        }
        try {
          const url = new URL(line);
          if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported protocol');
          const base = `${line}\0${pending.name}\0${pending.group}`;
          const occurrence = duplicates.get(base) ?? 0;
          duplicates.set(base, occurrence + 1);
          const id = createHash('sha256')
            .update(`${base}\0${occurrence}`)
            .digest('hex')
            .slice(0, 24);
          yield {
            ...pending,
            id,
            url: line,
            favorite: false,
            kind: inferKind(line, pending.group),
            ...entryMetadata(pending.name, pending.group, line, inferKind(line, pending.group)),
          };
        } catch {
          yield null;
        }
        pending = null;
      }
    }
    if (pending) yield null;
  } finally {
    lines.close();
    input.destroy();
  }
}
