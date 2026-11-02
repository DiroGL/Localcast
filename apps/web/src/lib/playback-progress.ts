import type { Channel } from '../../../../packages/shared/src/index.js';

// One compact value per content: local seconds,stream seconds; 'v' means watched.
// Empty modes are omitted. A legacy single value belongs to the local player.
// No titles, URLs, duration, timestamps or media are stored.
export const PROGRESS_PREFIX = 'localcast-progress:';
export type PlaybackMode = 'local' | 'stream';
export interface PlaybackPosition {
  seconds: number;
  watched: boolean;
}
export type PlaybackProgress = Record<PlaybackMode, PlaybackPosition>;
function parsePosition(value: string | undefined): PlaybackPosition {
  if (!value || !/^\d+v?$/.test(value)) return { seconds: 0, watched: false };
  const seconds = Number(value.replace(/v$/, ''));
  return Number.isSafeInteger(seconds)
    ? { seconds, watched: value.endsWith('v') }
    : { seconds: 0, watched: false };
}
export function parseProgress(value: string | null): PlaybackProgress {
  const parts = (value ?? '').split(',');
  if (parts.length > 2) return { local: parsePosition(''), stream: parsePosition('') };
  return { local: parsePosition(parts[0]), stream: parsePosition(parts[1]) };
}
const memory = new Map<string, string>();
const listeners = new Set<() => void>();
export function progressValue(id: string): string {
  if (memory.has(id)) return memory.get(id)!;
  try {
    return window.localStorage.getItem(PROGRESS_PREFIX + id) ?? '';
  } catch {
    return memory.get(id) ?? '';
  }
}
export function readProgress(id: string) {
  return parseProgress(progressValue(id));
}
function notify() {
  for (const listener of listeners) listener();
}
function storageChanged(event: StorageEvent) {
  if (event.key === null) memory.clear();
  else if (event.key.startsWith(PROGRESS_PREFIX))
    memory.delete(event.key.slice(PROGRESS_PREFIX.length));
  if (event.key === null || event.key.startsWith(PROGRESS_PREFIX)) notify();
}
export function subscribeProgress(listener: () => void) {
  if (!listeners.size) window.addEventListener('storage', storageChanged);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('storage', storageChanged);
  };
}
function writeProgress(id: string, progress: PlaybackProgress) {
  const format = (position: PlaybackPosition) =>
    position.seconds > 0 || position.watched
      ? `${Math.max(0, Math.floor(position.seconds))}${position.watched ? 'v' : ''}`
      : '';
  const local = format(progress.local),
    stream = format(progress.stream);
  const compact = local + (stream ? ',' + stream : '');
  if (progressValue(id) === compact) return;
  try {
    if (compact) window.localStorage.setItem(PROGRESS_PREFIX + id, compact);
    else window.localStorage.removeItem(PROGRESS_PREFIX + id);
    memory.delete(id);
  } catch {
    memory.set(id, compact);
  }
  notify();
}
export function canSaveProgress(channel: Channel | null | undefined) {
  return Boolean(
    channel &&
    channel.kind !== 'live' &&
    (channel.catchup || channel.category === 'series' || channel.category === 'movies'),
  );
}
export function saveProgress(
  channel: Channel,
  mode: PlaybackMode,
  position: number,
  duration: number | null,
) {
  if (!canSaveProgress(channel) || !Number.isFinite(position) || position < 0) return;
  const previous = readProgress(channel.id);
  const knownDuration = duration !== null && Number.isFinite(duration) && duration > 0;
  const seconds = knownDuration && position >= duration - 1 ? 0 : Math.floor(position);
  writeProgress(channel.id, {
    ...previous,
    [mode]: {
      seconds,
      watched: previous[mode].watched || (knownDuration && position >= duration * 0.95),
    },
  });
}
export function setProgressPosition(id: string, mode: PlaybackMode, seconds: number) {
  const previous = readProgress(id);
  writeProgress(id, { ...previous, [mode]: { ...previous[mode], seconds } });
}
export function toggleWatched(id: string, mode: PlaybackMode) {
  const progress = readProgress(id);
  writeProgress(id, {
    ...progress,
    [mode]: { ...progress[mode], watched: !progress[mode].watched },
  });
}
