import { useEffect, useState, useRef } from 'react';
import { CATEGORY_ICONS } from '../lib/catalog-icons.js';
import type { Category } from '../../../../packages/shared/src/index.js';
import { thumbnailUrl } from '../lib/images.js';

export function CatalogImage({
  url,
  name,
  category = 'tv',
}: {
  url?: string | null;
  name: string;
  category?: Category;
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
  return (
    <span ref={element} className={`catalog-image ${category}`}>
      {source && visible && !failed ? (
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
