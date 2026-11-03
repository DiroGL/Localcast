import type { Catalog, CatalogQuery } from '../../../../packages/catalog/src/index.js';
import type { LibraryItem } from '../../../../packages/shared/src/index.js';
import { cleanContentTitle, titleIdentity } from '../../../../packages/shared/src/content-title.js';

export function preferExactTitle(catalog: Catalog, options: CatalogQuery) {
  const query = cleanContentTitle(options.query || '');
  if (query) {
    const exact = catalog.library({ ...options, query, exactTitle: query });
    if (exact.total) return exact;
  }
  return catalog.library({ ...options, query });
}

export function identifyContent(catalog: Catalog, options: CatalogQuery) {
  const result = preferExactTitle(catalog, { ...options, limit: 100, page: 1 });
  const knownYears = new Map<string, Set<number>>();
  const base = (item: LibraryItem) => `${item.category}:${titleIdentity(item.name)}`;
  for (const item of result.items)
    if (item.category !== 'tv' && item.year) {
      const years = knownYears.get(base(item)) || new Set<number>();
      years.add(item.year);
      knownYears.set(base(item), years);
    }
  const groups = new Map<string, LibraryItem[]>();
  for (const item of result.items) {
    const years = knownYears.get(base(item));
    const year =
      item.category === 'tv' ? '' : item.year || (years?.size === 1 ? [...years][0] : '?');
    const key = `${base(item)}:${year}`;
    const group = groups.get(key) || [];
    group.push(item);
    groups.set(key, group);
  }
  return {
    result,
    alternatives: [...groups.values()].map((g) => g[0]),
    item: groups.size === 1 && result.total <= 100 ? result.items[0] : undefined,
  };
}
