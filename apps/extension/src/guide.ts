import type { TvGuide } from '../../../packages/shared/src/assistant.js';
export function xmltvTime(value: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*(Z|[+-]\d{4})?$/.exec(value);
  if (!m) return NaN;
  const sign = m[7]?.startsWith('-') ? -1 : 1;
  const offset =
    m[7] && m[7] !== 'Z' ? sign * (Number(m[7].slice(1, 3)) * 60 + Number(m[7].slice(3))) : 0;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)) / 1000 - offset * 60;
}
export function parseXmltv(text: string) {
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  if (xml.querySelector('parsererror') || xml.documentElement.tagName !== 'tv')
    throw new Error('El archivo no es una guía XMLTV válida.');
  const programmes: TvGuide['programmes'] = [],
    now = Date.now() / 1000;
  for (const p of xml.querySelectorAll('programme')) {
    const start = xmltvTime(p.getAttribute('start') ?? ''),
      end = xmltvTime(p.getAttribute('stop') ?? ''),
      channel = p.getAttribute('channel') ?? '';
    if (
      !channel ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end <= start ||
      end < now - 14 * 86400 ||
      start > now + 30 * 86400
    )
      continue;
    programmes.push({
      channel,
      title: p.querySelector('title')?.textContent?.slice(0, 300) || 'Sin título',
      description: p.querySelector('desc')?.textContent?.slice(0, 3000) || '',
      start,
      end,
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      updated: now,
    });
  }
  if (!programmes.length)
    throw new Error('La guía no contiene programas válidos entre hace 14 días y los próximos 30.');
  return { version: crypto.randomUUID(), programmes };
}
