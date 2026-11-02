export function televisionViewer(userAgent: string, query: URLSearchParams) {
  const forced = query.get('tv');
  if (forced === '0') return false;
  if (forced === '1' || forced === '2') return true;
  return /webos|web0s|netcast|smart[ -]?tv|hbbtv|lg browser|tizen|viera|vidaa|bravia/i.test(
    userAgent,
  );
}
