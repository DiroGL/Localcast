export function thumbnailUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.hostname === 'image.tmdb.org' && !/\.svg$/i.test(url.pathname)) {
      url.protocol = 'https:';
      url.pathname = url.pathname.replace(/^\/t\/p\/[^/]+\//, '/t/p/w185/');
      return url.href;
    }
  } catch {}
  return value;
}
