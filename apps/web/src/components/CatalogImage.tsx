import { useEffect, useState, useRef, type CSSProperties } from 'react';
import { monogram } from '../lib/monogram.js';
import { CATEGORY_ICONS } from '../lib/catalog-icons.js';
import type { Category } from '../../../../packages/shared/src/index.js';
import { thumbnailUrl } from '../lib/images.js';

/**
 * The picture of a card. Only what is final is drawn: the picture once it has loaded, or, when
 * there is none and none is coming, the stand-in. Nothing is ever drawn over something else.
 */
export function CatalogImage({
  url,
  name,
  category = 'tv',
  settled = true,
  upright = false,
}: {
  url?: string | null;
  name: string;
  category?: Category;
  /** False while a picture is still being looked for: the card stays empty meanwhile. */
  settled?: boolean;
  /** A series picture that is known to be a poster, not one of its wide stills. */
  upright?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const [ready, setReady] = useState<string | null>(null);
  const [near, setNear] = useState(false);
  const element = useRef<HTMLSpanElement>(null);
  const source = url ? thumbnailUrl(url, upright ? 'movies' : category) : null;
  const broken = source !== null && failed === source;
  useEffect(() => {
    if (near || !source || !element.current) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      // About a row ahead of the screen, so a picture is there by the time it is scrolled to.
      { rootMargin: '400px' },
    );
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [source, near]);
  const standIn = broken || (!source && settled);
  // A channel with no logo, or whose logo does not load, shows its initials.
  const initials = standIn && category === 'tv' ? monogram(name) : null;
  const Icon = CATEGORY_ICONS[category];
  return (
    <span
      ref={element}
      className={`catalog-image ${category}${initials ? ' monogram' : ''}`}
      style={initials ? ({ '--hue': initials.hue } as CSSProperties) : undefined}
    >
      {initials ? (
        <span className="monogram-text" aria-hidden="true">
          {initials.text}
        </span>
      ) : standIn ? (
        <Icon size={28} strokeWidth={1.6} aria-hidden="true" />
      ) : source && near ? (
        <img
          key={source}
          className={ready === source ? 'ready' : undefined}
          src={source}
          alt={`Imagen de ${name}`}
          decoding="async"
          referrerPolicy="no-referrer"
          // A picture already in the browser's cache is complete before any load event is heard.
          ref={(image) => {
            if (image?.complete && image.naturalWidth) setReady(source);
          }}
          onLoad={() => setReady(source)}
          onError={() => setFailed(source)}
        />
      ) : null}
    </span>
  );
}
