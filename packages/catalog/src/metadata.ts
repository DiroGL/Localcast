import { createHash } from 'node:crypto';
import type { Category, SourceMode } from '../../shared/src/index.js';

export function sortKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es')
    .replace(/\d+/g, (number) => number.padStart(10, '0'));
}
export function safeLogo(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.startsWith('//') ? `https:${value}` : value.trim());
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
export function episodeMetadata(name: string) {
  const formats = [
    /\bS\s*(\d{1,3})\s*[-._ ]*E\s*(\d{1,4})\b/i,
    /\b(\d{1,3})\s*x\s*(\d{1,4})\b/i,
    /\bT(?:emporada)?\s*(\d{1,3})\s*[-:._ ]*(?:E(?:p(?:isodio)?)?|C(?:ap(?:[ií]tulo)?)?)\s*(\d{1,4})\b/i,
  ];
  for (const pattern of formats) {
    const match = pattern.exec(name);
    if (!match) continue;
    const title = name
      .slice(0, match.index)
      .replace(/[\s\-–—|:._]+$/, '')
      .trim();
    if (!title) continue;
    return {
      title,
      season: Number(match[1]),
      episode: Number(match[2]),
      episodeTitle:
        name
          .slice(match.index + match[0].length)
          .replace(/^[\s\-–—|:._]+/, '')
          .trim() || null,
    };
  }
  return { title: name.trim(), season: null, episode: null, episodeTitle: null };
}
export function classify(name: string, group: string, url: string, kind: SourceMode): Category {
  const normalizedGroup = sortKey(group);
  let path = '';
  try {
    path = new URL(url).pathname;
  } catch {}
  if (/\bseries\b/i.test(normalizedGroup) || /\/series\//i.test(path)) return 'series';
  if (/\/live\//i.test(path)) return 'tv';
  if (/\/movie\//i.test(path) || /\b(cine|peliculas)\b/i.test(normalizedGroup)) return 'movies';
  if (kind === 'vod' && episodeMetadata(name).season !== null) return 'series';
  return kind === 'vod' ? 'movies' : 'tv';
}
export function entryMetadata(name: string, group: string, url: string, kind: SourceMode) {
  const category = classify(name, group, url, kind);
  const metadata = episodeMetadata(name);
  const seriesName = category === 'series' ? metadata.title : null;
  const seriesId = seriesName
    ? createHash('sha256')
        .update(seriesName.normalize('NFKC').replace(/\s+/g, ' ').toLocaleLowerCase('es'))
        .digest('hex')
        .slice(0, 24)
    : null;
  const yearMatch =
    /\(((?:19|20)\d{2})\)/.exec(seriesName ?? name)?.[1] ??
    (seriesName ?? name).match(/\b(?:19|20)\d{2}\b/g)?.at(-1);
  return {
    category,
    seriesId,
    seriesName,
    season: category === 'series' ? metadata.season : null,
    episode: category === 'series' ? metadata.episode : null,
    episodeTitle: category === 'series' ? metadata.episodeTitle : null,
    year: yearMatch ? Number(yearMatch) : null,
  };
}
