// What a channel with no logo shows instead of a generic icon: its initials on a colour that is
// always the same for that channel. Nothing is fetched, so it costs nothing to draw.

const QUALITY = new Set(['hd', 'fhd', 'uhd', 'sd', '4k', '8k', 'hevc', 'h264', 'h265']);

export type Monogram = { text: string; hue: number };

export function monogram(name: string): Monogram | null {
  const words = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    // Tags of the list ("(D)", "[ES]") and a country written before the name ("ES |", "FR:").
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/^\s*[A-Za-z]{2,3}\s*[:|]\s*/, '')
    .match(/[\p{L}\p{N}]+/gu)
    ?.filter((word) => !QUALITY.has(word.toLowerCase()));
  if (!words?.length) return null;
  const letters = Array.from(words.length === 1 ? words[0] : words[0][0] + words[1][0]);
  // The same channel in HD and in SD gets the same colour.
  const key = words.join(' ').toLowerCase();
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return { text: letters.slice(0, 2).join('').toUpperCase(), hue: hash % 360 };
}
