import { useEffect, useState } from 'react';
import { get, type Bootstrap } from './api.js';
const cache = new Map<string, { rating: string | null; expires: number }>();
// The provider's own poster of a series, which comes with its rating.
const posters = new Map<string, string>();
export const providerPoster = (id: string, revision: number) => posters.get(revision + ':' + id);
// Asked for once: bootstrap counts the whole catalogue, and the server answers nothing else
// meanwhile.
let token: Promise<string> | null = null;
/** The panel already has it from its own start-up: no second bootstrap is needed to ask. */
export function setAdminToken(value: string) {
  token = Promise.resolve(value);
}
function adminToken() {
  token ??= get<Bootstrap>('/api/bootstrap')
    .then((boot) => boot.token)
    .catch((error) => {
      token = null;
      throw error;
    });
  return token;
}
export async function askAssistant<T>(
  path: string,
  body: unknown,
  signal: AbortSignal,
): Promise<T> {
  const secret = await adminToken();
  const res = await fetch('/api/assistant/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Localcast-Token': secret },
    body: JSON.stringify(body),
    signal,
  });
  // A restarted server has another token.
  if (res.status === 403) token = null;
  if (!res.ok) throw new Error();
  return res.json();
}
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
    if (disabled || !missing.length) return () => abort.abort();
    const load = async () => {
      try {
        const result = await askAssistant<{
          ratings?: Record<string, unknown>;
          posters?: Record<string, unknown>;
        }>('ratings', { ids: missing.slice(0, 100) }, abort.signal);
        if (abort.signal.aborted) return;
        for (const id of missing) {
          const value = result.ratings?.[id];
          const rating = typeof value === 'string' ? value : null;
          const poster = result.posters?.[id];
          if (typeof poster === 'string') posters.set(revision + ':' + id, poster);
          if (posters.size > 2048) posters.delete(posters.keys().next().value!);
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
