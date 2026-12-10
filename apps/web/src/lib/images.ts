import type { Category } from '../../../../packages/shared/src/index.js';

export function thumbnailUrl(
  value: string,
  category: Category,
  density = globalThis.devicePixelRatio || 1,
): string {
  // Cards are about 235 × 290 px. A poster fills their width, so 342 px stay sharp up to a
  // 125 % screen and weigh half as much as 500 px. The 16:9 stills a list gives for a series
  // are cropped at the sides and need 780 px to keep enough height.
  return sizedImage(value, category === 'series' ? 'w780' : density > 1.3 ? 'w500' : 'w342');
}

// The picture each card showed first, by catalogue revision.
const chosen = new Map<string, string>();
/**
 * A card keeps the first picture it showed: a better one that turns up later is for the next
 * time the panel is opened, so what is on screen is never swapped.
 */
export function keepPicture(key: string, ...candidates: (string | null | undefined)[]) {
  let picture = chosen.get(key);
  if (!picture) {
    picture = candidates.find((value): value is string => Boolean(value));
    if (picture) chosen.set(key, picture);
    if (chosen.size > 4096) chosen.delete(chosen.keys().next().value!);
  }
  return picture;
}

export function sizedImage(value: string, size: 'w342' | 'w500' | 'w780' | 'w1280'): string {
  try {
    const url = new URL(value);
    if (url.hostname === 'image.tmdb.org' && !/\.svg$/i.test(url.pathname)) {
      url.protocol = 'https:';
      url.pathname = url.pathname.replace(/^\/t\/p\/[^/]+\//, `/t/p/${size}/`);
      return url.href;
    }
  } catch {}
  return value;
}
