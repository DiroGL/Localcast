import { useEffect, useState, useRef, type CSSProperties } from 'react';
import { monogram } from '../lib/monogram.js';
import { CATEGORY_ICONS } from '../lib/catalog-icons.js';
import type { Category } from '../../../../packages/shared/src/index.js';
import { thumbnailUrl } from '../lib/images.js';

export function CatalogImage({
  url,
  name,
  category = 'tv',
  settled = true,
}: {
  url?: string | null;
  name: string;
  category?: Category;
  /** False while a picture is still being looked for: the card keeps its neutral icon, so it
   * does not change twice. */
  settled?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState(false);
  const element = useRef<HTMLSpanElement>(null);
  const source = url ? thumbnailUrl(url, category) : null;
  const Icon = CATEGORY_ICONS[category];
  useEffect(() => setFailed(false), [url]);
  useEffect(() => {
    setVisible(false);
    if (!source || !element.current) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '80px' },
    );
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [source]);
  // A channel with no logo, or whose logo does not load, shows its initials.
  const initials = category === 'tv' && settled && (!source || failed) ? monogram(name) : null;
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
      ) : source && visible && !failed ? (
        <img
          src={source}
          alt={`Imagen de ${name}`}
          loading="lazy"
          decoding="async"
          fetchPriority="low"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <Icon size={28} strokeWidth={1.6} aria-hidden="true" />
      )}
    </span>
  );
}
