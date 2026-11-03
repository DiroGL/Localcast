// These decorations describe a release, not the work's title. Keep the original
// catalogue label/ID unchanged and never discard substantive parenthetical text.
const technical =
  /^(?:(?:4k|8k|uhd|fhd|hd|sd|720p|1080p|2160p|4320p|hdr10\+?|hdr|dv|dolby\s*vision|hevc|avc|[hx][ .-]?26[45]|bluray|blu[ .-]?ray|web[ .-]?dl|webrip|remux)\s*[-+|/,· ]*\s*)+$/i;
const suffix =
  /(?:\s+|\s*[-|·]\s*)(?:4k|8k|uhd|fhd|hd|sd|720p|1080p|2160p|hdr10\+?|hdr|dv|dolby\s*vision|hevc|avc|[hx][ .-]?26[45]|bluray|blu[ .-]?ray|web[ .-]?dl|webrip|remux)\s*$/i;

export function cleanContentTitle(value: string): string {
  const original = value.normalize('NFKC').trim();
  let cleaned = original
    .replace(/\(([^()]*)\)|\[([^\[\]]*)\]/g, (all, a, b) => {
      const inside = String(a ?? b).trim();
      return technical.test(inside) || /^(?:19|20)\d{2}$/.test(inside) ? ' ' : all;
    })
    .replace(/\s+/g, ' ')
    .trim();
  for (let i = 0; i < 12 && suffix.test(cleaned); i++) cleaned = cleaned.replace(suffix, '').trim();
  cleaned = cleaned.replace(/[\s|·-]+$/, '').trim();
  return cleaned && /[\p{L}\p{N}]/u.test(cleaned) ? cleaned : original;
}

export function titleIdentity(value: string) {
  return cleanContentTitle(value)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^(?:el|la|los|las|the)\s+/, '');
}

export function explicitTitleYear(value: string): number | undefined {
  const match =
    /[\[(]((?:19|20)\d{2})[\])]/.exec(value) ||
    /\b(?:año|ano|versi[oó]n de)\s+((?:19|20)\d{2})\b/i.exec(value);
  return match ? Number(match[1]) : undefined;
}
