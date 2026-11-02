import {
  Bike,
  BookOpen,
  CalendarDays,
  Clapperboard,
  Compass,
  Crown,
  Drama,
  Dribbble,
  Flag,
  FolderClosed,
  GalleryVerticalEnd,
  Gauge,
  Globe2,
  Goal,
  Dumbbell,
  Heart,
  Laugh,
  MicVocal,
  Newspaper,
  Orbit,
  Search,
  Shield,
  Snowflake,
  Sparkles,
  Swords,
  Theater,
  Trophy,
  TvMinimal,
  UsersRound,
  WandSparkles,
  Ghost,
  type LucideIcon,
} from 'lucide-react';
import { normalize } from '../lib/text.js';
import type { Category } from '../../../../packages/shared/src/index.js';
import ar from 'flag-icons/flags/4x3/ar.svg';
import be from 'flag-icons/flags/4x3/be.svg';
import bg from 'flag-icons/flags/4x3/bg.svg';
import br from 'flag-icons/flags/4x3/br.svg';
import ca from 'flag-icons/flags/4x3/ca.svg';
import ch from 'flag-icons/flags/4x3/ch.svg';
import de from 'flag-icons/flags/4x3/de.svg';
import dk from 'flag-icons/flags/4x3/dk.svg';
import es from 'flag-icons/flags/4x3/es.svg';
import fr from 'flag-icons/flags/4x3/fr.svg';
import gb from 'flag-icons/flags/4x3/gb.svg';
import gr from 'flag-icons/flags/4x3/gr.svg';
import it from 'flag-icons/flags/4x3/it.svg';
import mk from 'flag-icons/flags/4x3/mk.svg';
import mx from 'flag-icons/flags/4x3/mx.svg';
import nl from 'flag-icons/flags/4x3/nl.svg';
import no from 'flag-icons/flags/4x3/no.svg';
import pl from 'flag-icons/flags/4x3/pl.svg';
import pt from 'flag-icons/flags/4x3/pt.svg';
import ro from 'flag-icons/flags/4x3/ro.svg';
import ru from 'flag-icons/flags/4x3/ru.svg';
import se from 'flag-icons/flags/4x3/se.svg';
import us from 'flag-icons/flags/4x3/us.svg';

const countries: Record<string, string> = {
  argentina: ar,
  belgica: be,
  bulgaria: bg,
  brasil: br,
  canada: ca,
  suiza: ch,
  alemania: de,
  dinamarca: dk,
  espana: es,
  francia: fr,
  'reino unido': gb,
  grecia: gr,
  italia: it,
  macedonia: mk,
  mexico: mx,
  holanda: nl,
  'paises bajos': nl,
  noruega: no,
  polonia: pl,
  portugal: pt,
  rumania: ro,
  rusia: ru,
  suecia: se,
  'usa estados unidos': us,
  'estados unidos': us,
  usa: us,
};
const themes: { pattern: RegExp; Icon: LucideIcon; tone: string }[] = [
  { pattern: /\b(?:f1|formula 1)\b/, Icon: Gauge, tone: 'sport' },
  { pattern: /\b(?:moto|motogp|motociclismo)\b/, Icon: Bike, tone: 'sport' },
  { pattern: /\b(?:nba|baloncesto|basket)\b/, Icon: Dribbble, tone: 'sport' },
  { pattern: /\b(?:nfl|futbol americano)\b/, Icon: Flag, tone: 'sport' },
  { pattern: /\b(?:nhl|hockey)\b/, Icon: Snowflake, tone: 'sport' },
  { pattern: /\b(?:tennis|tenis)\b/, Icon: Trophy, tone: 'sport' },
  { pattern: /\b(?:ufc|boxeo|lucha)\b/, Icon: Dumbbell, tone: 'sport' },
  { pattern: /\b(?:liga|futbol)\b/, Icon: Goal, tone: 'sport' },
  { pattern: /\bdeport/, Icon: Trophy, tone: 'sport' },
  { pattern: /\b(?:concierto|musica)/, Icon: MicVocal, tone: 'music' },
  { pattern: /\b(?:noticias|politica)\b/, Icon: Newspaper, tone: 'info' },
  { pattern: /\b(?:crimen|guerra)\b/, Icon: Shield, tone: 'drama' },
  { pattern: /\b(?:terror|horror)\b/, Icon: Ghost, tone: 'drama' },
  { pattern: /\b(?:ciencia|ficcion)\b/, Icon: Orbit, tone: 'fantasy' },
  { pattern: /\bfantasia\b/, Icon: WandSparkles, tone: 'fantasy' },
  { pattern: /\b(?:anime|animacion|infantil)\b/, Icon: Sparkles, tone: 'fantasy' },
  { pattern: /\b(?:superheroes|sagas)\b/, Icon: Shield, tone: 'fantasy' },
  { pattern: /\b(?:accion|aventura)\b/, Icon: Swords, tone: 'action' },
  { pattern: /\bcomedia\b/, Icon: Laugh, tone: 'comedy' },
  { pattern: /\b(?:romance|telenovelas)\b/, Icon: Heart, tone: 'drama' },
  { pattern: /\b(?:familiar|familia)\b/, Icon: UsersRound, tone: 'comedy' },
  { pattern: /\bdrama\b/, Icon: Drama, tone: 'drama' },
  { pattern: /\bmisterio\b/, Icon: Search, tone: 'fantasy' },
  { pattern: /\bdocumental/, Icon: BookOpen, tone: 'info' },
  { pattern: /\b(?:western|oeste)\b/, Icon: Compass, tone: 'action' },
  { pattern: /\b(?:clasicos|antiguas)\b/, Icon: Crown, tone: 'action' },
  { pattern: /\b(?:estrenos|4k)\b/, Icon: Clapperboard, tone: 'cinema' },
  { pattern: /\b(?:reality|programas)\b/, Icon: TvMinimal, tone: 'info' },
  { pattern: /\b(?:recopilacion|multigenero|barrio)\b/, Icon: Theater, tone: 'cinema' },
  { pattern: /\beventos\b/, Icon: CalendarDays, tone: 'info' },
  { pattern: /\b(?:africa|arabes|caribe|latinos?|internacional)\b/, Icon: Globe2, tone: 'info' },
];

export function FolderIcon({ name, category }: { name: string; category: Category }) {
  const label = normalize(name).trim();
  const flag = countries[label];
  const theme = themes.find(({ pattern }) => pattern.test(label));
  const Icon =
    theme?.Icon ??
    (category === 'movies'
      ? Clapperboard
      : category === 'series'
        ? GalleryVerticalEnd
        : FolderClosed);
  return (
    <span
      className={`folder-symbol ${flag ? 'country' : (theme?.tone ?? category)}`}
      aria-hidden="true"
    >
      {flag ? <img src={flag} alt="" decoding="async" /> : <Icon size={18} strokeWidth={1.7} />}
    </span>
  );
}
