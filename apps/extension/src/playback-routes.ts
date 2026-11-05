import type { PrivateChannel } from '../../../packages/shared/src/index.js';
import { archiveDate } from '../../../packages/shared/src/catchup.js';
export type PlaybackEngine = 'native' | 'hls' | 'mpegts' | 'adaptive' | 'remux' | 'audio' | 'video';
export type PlaybackRoute = {
  engine: PlaybackEngine;
  url: string;
  live: boolean;
  normalize: boolean;
};
export function hlsAlternative(value: string): string | null {
  const url = new URL(value);
  if (!/^\/live\/[^/]+\/[^/]+\/\d+\.ts$/i.test(url.pathname)) return null;
  url.pathname = url.pathname.replace(/\.ts$/i, '.m3u8');
  return url.href;
}
export function archivePlaybackSource(
  entry: PrivateChannel,
  position: number,
): { url: string; offset: number } | null {
  if (!entry.catchup) return null;
  const url = new URL(entry.url),
    parts = url.pathname.split('/');
  if (parts.length !== 7 || parts[1] !== 'timeshift' || !/^\d+\.ts$/i.test(parts[6])) return null;
  const original = Math.floor(entry.catchup.start / 60) * 60;
  const requested = Math.floor((original + Math.max(0, position)) / 60) * 60;
  if (requested >= entry.catchup.end) return null;
  parts[4] = String(Math.ceil((entry.catchup.end - requested) / 60));
  parts[5] = archiveDate(requested, entry.catchup.timezone);
  url.pathname = parts.join('/');
  return { url: url.href, offset: requested - original };
}
export function recoveryRoute(
  entry: PrivateChannel,
  current: PlaybackRoute,
  attempted: Set<string>,
  reason: 'media' | 'network',
  status?: number,
): PlaybackRoute | null {
  if (
    reason === 'network' &&
    !(
      current.engine === 'hls' &&
      current.url !== entry.url &&
      [404, 405, 415].includes(status ?? 0)
    )
  )
    return null;
  const hls = hlsAlternative(entry.url);
  const choices: PlaybackRoute[] = [];
  if (current.engine === 'adaptive' && current.url === entry.url && hls)
    choices.push({ engine: 'hls', url: hls, live: true, normalize: true });
  if (current.engine !== 'adaptive')
    choices.push({
      engine: 'adaptive',
      url: current.engine === 'hls' && reason === 'media' ? current.url : entry.url,
      live: entry.kind === 'live',
      normalize: true,
    });
  return choices.find((route) => !attempted.has(route.engine + '\0' + route.url)) ?? null;
}
