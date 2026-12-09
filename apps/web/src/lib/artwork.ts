import { useEffect, useState } from 'react';
import type { LibraryItem } from '../../../../packages/shared/src/index.js';
import { askAssistant } from './provider-ratings.js';

// Pictures found on the Internet for cards that came without one, by catalogue revision.
const found = new Map<string, string>();
// What was asked and not found, so a card that has none is not asked for again and again.
const asked = new Map<string, number>();
const RETRY_AFTER = 5 * 60000;

/**
 * Asks, once the cards are on screen, for the pictures the catalogue lacks. The page is never
 * held back by it: the cards are drawn first and a picture that arrives simply appears.
 */
export function useArtwork(items: LibraryItem[], revision: number, disabled: boolean) {
  const [, redraw] = useState(0);
  const ids = items
    .filter((item) => !item.logo && !item.poster && item.category)
    .map((item) => item.id)
    .filter((id) => {
      const key = revision + ':' + id;
      return !found.has(key) && (asked.get(key) ?? 0) < Date.now() - RETRY_AFTER;
    })
    .slice(0, 24);
  const signature = ids.join(',');
  useEffect(() => {
    if (disabled || !ids.length) return;
    const abort = new AbortController();
    // Paging quickly through the catalogue should not ask for every page it passes.
    const timer = setTimeout(async () => {
      try {
        const result = await askAssistant<{ posters?: Record<string, unknown> }>(
          'artwork',
          { ids },
          abort.signal,
        );
        if (abort.signal.aborted) return;
        for (const id of ids) {
          const key = revision + ':' + id;
          const poster = result.posters?.[id];
          if (typeof poster === 'string' && /^https:\/\//.test(poster)) found.set(key, poster);
          else asked.set(key, Date.now());
        }
        if (found.size > 2048) found.delete(found.keys().next().value!);
        if (asked.size > 4096) asked.delete(asked.keys().next().value!);
        redraw((value) => value + 1);
      } catch {
        if (abort.signal.aborted) return;
        // Without an answer the cards settle for their own placeholder; they are asked again
        // later.
        for (const id of ids) asked.set(revision + ':' + id, Date.now());
        redraw((value) => value + 1);
      }
    }, 600);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [signature, revision, disabled]);
  const artwork = (id: string) => found.get(revision + ':' + id);
  /** True once the lookup for this card is over, with or without a result. */
  artwork.settled = (id: string) => {
    const key = revision + ':' + id;
    return found.has(key) || asked.has(key);
  };
  return artwork;
}
