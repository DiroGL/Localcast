import { useEffect, useState } from 'react';
import { get, hasApiTransport, type Bootstrap } from './api.js';
const cache = new Map<string, { rating: string | null; expires: number }>();
export function useProviderRatings(ids: string[], revision: number, disabled: boolean) {
  const signature = ids.join(',');
  const [ratings, setRatings] = useState<Record<string, string | null>>({});
  useEffect(() => {
    const abort = new AbortController();
    const current: Record<string, string | null> = {};
    const missing: string[] = [];
    for (const id of ids) {
      const cached = cache.get(revision + ':' + id);
      if (cached && cached.expires > Date.now()) current[id] = cached.rating;
      else missing.push(id);
    }
    setRatings(current);
    if (hasApiTransport()) {
      setRatings(Object.fromEntries(ids.map((id) => [id, null])));
      return () => abort.abort();
    }
    if (disabled || !missing.length) return () => abort.abort();
    const load = async () => {
      try {
        const boot = await get<Bootstrap>('/api/bootstrap', abort.signal);
        const res = await fetch('/api/assistant/ratings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Localcast-Token': boot.token },
          body: JSON.stringify({ ids: missing.slice(0, 100) }),
          signal: abort.signal,
        });
        if (!res.ok) throw new Error();
        const result = await res.json();
        if (abort.signal.aborted) return;
        for (const id of missing) {
          const rating = typeof result.ratings?.[id] === 'string' ? result.ratings[id] : null;
          current[id] = rating;
          cache.set(revision + ':' + id, {
            rating,
            expires: Date.now() + (rating ? 86400000 : 60000),
          });
        }
      } catch {
        if (abort.signal.aborted) return;
        for (const id of missing) current[id] = null;
      }
      if (cache.size > 2048) {
        const keys = [...cache.keys()];
        for (const key of keys.slice(0, cache.size - 2048)) cache.delete(key);
      }
      setRatings({ ...current });
    };
    void load();
    return () => abort.abort();
  }, [signature, revision, disabled]);
  return ratings;
}
