import { useSyncExternalStore } from 'react';
import type { TvGuide } from '../../../../packages/shared/src/assistant.js';
import { get } from './api.js';

type Snapshot = { data: TvGuide | null; error: string };
let snapshot: Snapshot = { data: null, error: '' };
let pending: Promise<void> | null = null;
let scope: number | undefined;
let generation = 0;
const listeners = new Set<() => void>();
function publish(value: Snapshot) {
  snapshot = value;
  for (const listener of listeners) listener();
}
export function preloadTvGuide(revision?: number, force = false): Promise<void> {
  if (revision !== undefined && revision !== scope) {
    scope = revision;
    generation++;
    pending = null;
    publish({ data: null, error: '' });
  }
  if (pending) return pending;
  if (snapshot.data && !force) return Promise.resolve();
  const current = generation;
  pending = get<TvGuide>('/api/assistant/guide/snapshot')
    .then((data) => {
      if (current !== generation) return;
      if (!data.channels.every((c) => typeof c.order === 'number'))
        throw new Error('Reinicia Localcast para cargar la guía en el orden de la lista.');
      publish({
        data: { ...data, channels: [...data.channels].sort((a, b) => a.order! - b.order!) },
        error: '',
      });
    })
    .catch((error) => {
      if (current === generation) {
        // A busy catalog is normal during startup, not a failed guide load.
        const message = String(error.message ?? '');
        publish({ data: snapshot.data, error: /^E504\b/.test(message) ? '' : message });
      }
    })
    .finally(() => {
      if (current === generation) pending = null;
    });
  return pending;
}
export function useTvGuideSnapshot() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => snapshot,
  );
}

export async function checkTvGuideUpdates(revision: number) {
  if (!snapshot.data) return preloadTvGuide(revision);
  try {
    const progress = await get<{ version: string; running: boolean }>(
      '/api/assistant/guide/progress',
    );
    if (!progress.running && progress.version !== snapshot.data.version)
      await preloadTvGuide(revision, true);
  } catch {}
}
