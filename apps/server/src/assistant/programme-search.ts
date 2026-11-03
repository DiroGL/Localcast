import { normalized } from '../../../../packages/shared/src/assistant.js';

const normalize = (text: string) =>
  normalized(text)
    .replace(/\bmoto\s*gp\b/g, 'motogp')
    .replace(/\bmoto\s*([23])\b/g, 'moto$1')
    .replace(/\bmalaysia\b/g, 'malasia');

export function programmeMatcher(query: string) {
  const q = normalize(query);
  const discipline = q.match(/\b(motogp|moto2|moto3)\b/)?.[1];
  const sprint = /\bsprint\b/.test(q);
  const race = !sprint && /\b(carreras?|race)\b/.test(q);
  const tokens = q
    .replace(/\b(gp|gran premio|catch\s*up)\b/g, ' ')
    .split(/\W+/)
    .filter(
      (t) =>
        t &&
        ![
          'el',
          'la',
          'los',
          'las',
          'de',
          'del',
          'en',
          'ver',
          ...(discipline ? [discipline] : []),
          ...(race ? ['carrera', 'carreras', 'race'] : []),
          ...(sprint ? ['sprint'] : []),
        ].includes(t),
    );
  return (title: string, description: string, channel: string) => {
    const name = normalize(title);
    // Descriptions often describe the whole meeting, including other classes.
    const titleClass = name.match(/\b(motogp|moto2|moto3)\b/)?.[1];
    if (
      discipline &&
      (titleClass ? titleClass !== discipline : !normalize(channel).includes(discipline))
    )
      return false;
    if (
      (race || sprint) &&
      /\b(post|previa|previo|resumen|highlights|analisis|tertulia)\b/.test(name)
    )
      return false;
    if (sprint && !/\bsprint\b/.test(name)) return false;
    if (
      race &&
      (/\b(sprint|libres?|entrenamientos?|practice|clasificacion|qualifying|warm\s*up)\b/.test(
        name,
      ) ||
        !/\b(carreras?|race|grand prix|gran premio)\b/.test(name))
    )
      return false;
    const text = normalize(`${channel} ${title} ${description}`);
    return tokens.every((token) => text.includes(token));
  };
}
