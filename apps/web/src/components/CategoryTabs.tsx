import type { CatalogStats, Category } from '../../../../packages/shared/src/index.js';
import { CATEGORY_LABELS } from '../../../../packages/shared/src/index.js';
import { number } from '../lib/text.js';
import { Star, History } from 'lucide-react';
import { CATEGORY_ICONS } from '../lib/catalog-icons.js';

export function CategoryTabs({
  view,
  category,
  stats,
  onCategory,
  onFavorites,
  onCatchup,
  catchupCount,
}: {
  view: string;
  category: Category;
  stats: CatalogStats | null;
  onCategory: (category: Category) => void;
  onFavorites: () => void;
  onCatchup: () => void;
  catchupCount: number | null;
}) {
  return (
    <nav className="category-tabs" aria-label="Navegación principal">
      {(['tv', 'series', 'movies'] as Category[]).map((item) => {
        const Icon = CATEGORY_ICONS[item];
        return (
          <button
            key={item}
            className={`category-tab category-tab-${item}`}
            aria-current={view === 'library' && category === item ? 'page' : undefined}
            onClick={() => onCategory(item)}
          >
            <span className="category-tab-icon" aria-hidden="true">
              <Icon size={20} strokeWidth={1.7} />
            </span>
            <span className="category-label">{CATEGORY_LABELS[item]}</span>
            <span className="category-count">{number(stats?.categories?.[item] ?? 0)}</span>
          </button>
        );
      })}
      <button
        className="category-tab category-tab-catchup"
        aria-current={view === 'catchup' ? 'page' : undefined}
        onClick={onCatchup}
      >
        <span className="category-tab-icon" aria-hidden="true">
          <History size={20} strokeWidth={1.7} />
        </span>
        <span className="category-label">Catch up</span>
        {catchupCount !== null && <span className="category-count">{number(catchupCount)}</span>}
      </button>
      <button
        className="category-tab category-tab-favorites"
        aria-current={view === 'favorites' ? 'page' : undefined}
        onClick={onFavorites}
      >
        <span className="category-tab-icon" aria-hidden="true">
          <Star size={20} strokeWidth={1.7} />
        </span>
        <span className="category-label">Favoritos</span>
        <span className="category-count">{number(stats?.favorites ?? 0)}</span>
      </button>
    </nav>
  );
}
