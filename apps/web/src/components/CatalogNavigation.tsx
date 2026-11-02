import { useState } from 'react';
import { Search } from 'lucide-react';
import { FolderIcon } from './FolderIcon.js';
import type { Group } from '../../../../packages/shared/src/index.js';
import { CATEGORY_LABELS } from '../../../../packages/shared/src/index.js';
import { number, normalize, folderLabel } from '../lib/text.js';
import type { LibraryLocation } from './LibraryBrowser.js';

const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
export function CatalogNavigation({
  view,
  location,
  groups,
  onFolder,
}: {
  view: string;
  location: LibraryLocation;
  groups: Group[];
  onFolder: (group: string) => void;
}) {
  const [filter, setFilter] = useState('');
  const [sorting, setSorting] = useState('name-asc');
  const folders = groups
    .filter(
      (group) =>
        group.category === location.category && normalize(group.name).includes(normalize(filter)),
    )
    .sort((a, b) =>
      sorting === 'count-desc'
        ? b.count - a.count || collator.compare(a.name, b.name)
        : sorting === 'count-asc'
          ? a.count - b.count || collator.compare(a.name, b.name)
          : collator.compare(folderLabel(a.name), folderLabel(b.name)) *
            (sorting === 'name-desc' ? -1 : 1),
    );
  return (
    <>
      <div className="group-heading">
        <span className="nav-label">
          CARPETAS · {CATEGORY_LABELS[location.category].toLocaleUpperCase('es')}
        </span>
        <span>{folders.length}</span>
      </div>
      <label className="group-search">
        <Search size={14} />
        <input
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Filtrar carpetas"
          aria-label="Filtrar carpetas"
        />
      </label>
      <select
        className="folder-sort"
        aria-label="Ordenar carpetas"
        value={sorting}
        onChange={(event) => setSorting(event.target.value)}
      >
        <option value="name-asc">Carpetas: A–Z</option>
        <option value="name-desc">Carpetas: Z–A</option>
        <option value="count-desc">Más contenido primero</option>
        <option value="count-asc">Menos contenido primero</option>
      </select>
      <div className="group-list">
        {folders.map((group) => (
          <button
            key={group.name}
            title={group.name}
            className={`group-button ${view === 'library' && location.group === group.name ? 'selected' : ''}`}
            onClick={() => onFolder(group.name)}
          >
            <FolderIcon name={group.name} category={location.category} />
            <span>{folderLabel(group.name)}</span>
            <small>{number(group.count)}</small>
          </button>
        ))}
        {!folders.length && <p className="sidebar-empty">No hay carpetas que coincidan.</p>}
      </div>
    </>
  );
}
