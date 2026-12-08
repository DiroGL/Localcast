import type { Category } from '../../../../packages/shared/src/index.js';

export function thumbnailUrl(value: string, category: Category): string {
  // Cards are about 235 × 290 px: posters fit in 500 px of width, while the 16:9 stills of
  // series are cropped at the sides and need 780 px to keep enough height.
  return sizedImage(value, category === 'series' ? 'w780' : 'w500');
}

export function sizedImage(value: string, size: 'w500' | 'w780' | 'w1280'): string {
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
