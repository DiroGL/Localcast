import { useSyncExternalStore } from 'react';
import { parseProgress, progressValue, subscribeProgress } from './playback-progress.js';

export function usePlaybackProgress(id: string) {
  const value = useSyncExternalStore(subscribeProgress, () => progressValue(id));
  return parseProgress(value);
}
