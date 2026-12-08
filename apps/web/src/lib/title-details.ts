import { useEffect, useState } from 'react';
import type { TitleDetails } from '../../../../packages/shared/src/index.js';
import { askAssistant } from './provider-ratings.js';

const cache = new Map<string, { details: TitleDetails | null; expires: number }>();

/** Asked for after the view is already on screen: nothing waits for the provider. */
export function useTitleDetails(id: string | null, revision: number, disabled: boolean) {
  const key = id && revision + ':' + id;
  const [answer, setAnswer] = useState<{ key: string; details: TitleDetails | null } | null>(null);
  const saved = key ? cache.get(key) : undefined;
  const fresh = saved && saved.expires > Date.now() ? saved : undefined;
  useEffect(() => {
    if (!id || !key || disabled || fresh) return;
    const abort = new AbortController();
    const settle = (details: TitleDetails | null) => {
      if (abort.signal.aborted) return;
      cache.set(key, { details, expires: Date.now() + (details ? 86400000 : 60000) });
      if (cache.size > 200) cache.delete(cache.keys().next().value!);
      setAnswer({ key, details });
    };
    askAssistant<{ details?: TitleDetails | null }>('details', { id }, abort.signal)
      .then((result) => settle(result.details || null))
      .catch(() => settle(null));
    return () => abort.abort();
  }, [key, disabled]);
  const current = fresh ?? (answer && answer.key === key ? answer : undefined);
  return { details: current?.details ?? null, loading: Boolean(key) && !current && !disabled };
}
