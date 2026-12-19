/**
 * Amazon names every Fire TV model AFT… (AFTMM, AFTKA, AFTSSS…) in its browsers' user agent; the
 * Fire tablets are KF…, and they keep the full interface.
 */
const FIRE_TV = /\bAFT[A-Z0-9]+\b/;

export function televisionViewer(userAgent: string, query: URLSearchParams) {
  const forced = query.get('tv');
  if (forced === '0') return false;
  if (forced === '1' || forced === '2') return true;
  return (
    /webos|web0s|netcast|smart[ -]?tv|hbbtv|lg browser|tizen|viera|vidaa|bravia/i.test(userAgent) ||
    FIRE_TV.test(userAgent)
  );
}
