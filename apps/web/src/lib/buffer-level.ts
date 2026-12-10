import {
  BUFFER_PLANS,
  type BufferPlan,
  type Stall,
} from '../../../../packages/shared/src/playback-buffer.js';
import type { BufferSetting } from '../../../../packages/shared/src/index.js';

const KEY = 'localcast.bufferLevel';

/** The level this device last settled on, kept so a weak connection is not rediscovered each time. */
export function savedBufferLevel(): { level: number; changedAt: number } {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (value && Number.isFinite(value.level) && Number.isFinite(value.changedAt))
      return { level: Math.max(0, Math.floor(value.level)), changedAt: Number(value.changedAt) };
  } catch {
    /* No storage or a damaged value: start at the first level. */
  }
  return { level: 0, changedAt: Date.now() };
}
export function saveBufferLevel(level: number, changedAt: number) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ level, changedAt }));
  } catch {
    /* The level then lasts only until the page is closed. */
  }
}

/** The plan for a level; an older server that sends nothing leaves today's behaviour. */
export function planFor(setting: BufferSetting | undefined, level: number): BufferPlan {
  const levels = setting?.levels;
  if (!levels?.length) return BUFFER_PLANS.short;
  return levels[Math.min(Math.max(0, level), levels.length - 1)];
}

/**
 * Reports each time playback stopped for lack of data and then resumed, with how long it took.
 * Starting up, seeking and pausing are not stalls: the page waits for the first picture and a seek
 * by itself, and a paused video does not ask for data.
 */
export function trackStalls(
  element: HTMLVideoElement,
  report: (stall: Stall) => void,
  ignore: () => boolean = () => false,
) {
  let since = 0;
  const waiting = () => {
    if (since || element.seeking || element.paused || element.currentTime < 1 || ignore()) return;
    since = Date.now();
  };
  const resumed = () => {
    if (!since) return;
    const stall = { at: since, seconds: (Date.now() - since) / 1000 };
    since = 0;
    report(stall);
  };
  const cancel = () => {
    since = 0;
  };
  element.addEventListener('waiting', waiting);
  element.addEventListener('playing', resumed);
  element.addEventListener('seeking', cancel);
  element.addEventListener('pause', cancel);
  return () => {
    element.removeEventListener('waiting', waiting);
    element.removeEventListener('playing', resumed);
    element.removeEventListener('seeking', cancel);
    element.removeEventListener('pause', cancel);
  };
}
