import { useEffect, useState } from 'react';
import type { TitleDetails } from '../../../../packages/shared/src/index.js';
import { askAssistant } from './provider-ratings.js';

const cache = new Map<string, { details: TitleDetails | null; expires: number }>();

// One request per title, shared by whoever asks: the card that is hovered or opened, and the
// sheet that is drawn right after it.
const inflight = new Map<string, Promise<TitleDetails | null>>();
function request(id: string, key: string) {
  let pending = inflight.get(key);
  if (!pending) {
    pending = askAssistant<{ details?: TitleDetails | null }>(
      'details',
      { id },
      AbortSignal.timeout(30000),
    )
      .then((result) => result.details || null)
      .catch(() => null)
      .then((details) => {
        cache.set(key, { details, expires: Date.now() + (details ? 86400000 : 60000) });
        if (cache.size > 200) cache.delete(cache.keys().next().value!);
        inflight.delete(key);
        return details;
      });
    inflight.set(key, pending);
  }
  return pending;
}
/** Starts asking before the sheet exists, so that by the time it opens the answer is near. */
export function prefetchTitleDetails(id: string, revision: number) {
  const key = revision + ':' + id;
  const saved = cache.get(key);
  if (saved && saved.expires > Date.now()) return;
  void request(id, key);
}

/** Asked for after the view is already on screen: nothing waits for the provider. */
export function useTitleDetails(id: string | null, revision: number, disabled: boolean) {
  const key = id && revision + ':' + id;
  const [answer, setAnswer] = useState<{ key: string; details: TitleDetails | null } | null>(null);
  const saved = key ? cache.get(key) : undefined;
  const fresh = saved && saved.expires > Date.now() ? saved : undefined;
  useEffect(() => {
    if (!id || !key || disabled || fresh) return;
    let current = true;
    void request(id, key).then((details) => {
      if (current) setAnswer({ key, details });
    });
    return () => {
      current = false;
    };
  }, [key, disabled]);
  const current = fresh ?? (answer && answer.key === key ? answer : undefined);
  return { details: current?.details ?? null, loading: Boolean(key) && !current && !disabled };
}
