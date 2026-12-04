import { CaretSortIcon } from '@radix-ui/react-icons';
import { useRef } from 'react';

import {
  FAVORITES_SORT_FIELD_LABELS,
  FAVORITES_SORT_FIELDS,
  favoritesSortDirectionLabel,
  type FavoritesSortDirection,
  type FavoritesSortField,
} from './favoritesSort';

const CLEAR_ICON = (
  <svg viewBox="0 0 12 12">
    <path d="M3 3l6 6M9 3l-6 6" />
  </svg>
);

export interface FavoritesToolbarProps {
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  sortField: FavoritesSortField;
  sortDirection: FavoritesSortDirection;
  onSortFieldChange: (field: FavoritesSortField) => void;
  onSortDirectionChange: (direction: FavoritesSortDirection) => void;
}

export function FavoritesToolbar({
  searchQuery,
  onSearchQueryChange,
  sortField,
  sortDirection,
  onSortFieldChange,
  onSortDirectionChange,
}: FavoritesToolbarProps) {
  const searchInputRef = useRef<HTMLInputElement>(null);

  function handleClear() {
    onSearchQueryChange('');
    searchInputRef.current?.focus();
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape' && searchQuery.length > 0) {
      e.preventDefault();
      handleClear();
    }
  }

  return (
    <div
      className="favorites-toolbar inspector-rail-toolbar"
      role="toolbar"
      aria-label="Favorites filter and sort"
    >
      <div className="favorites-search inspector-rail-field">
        <input
          ref={searchInputRef}
          type="search"
          className="favorites-search-input inspector-rail-text-input"
          aria-label="Filter favorites by name"
          placeholder="Search favorites"
          value={searchQuery}
          onChange={(e) => onSearchQueryChange(e.target.value)}
          onKeyDown={handleSearchKeyDown}
        />
        {searchQuery.length > 0 && (
          <button
            type="button"
            className="favorites-search-clear"
            aria-label="Clear search"
            onClick={handleClear}
          >
            {CLEAR_ICON}
          </button>
        )}
      </div>

      {/* A native select and a button that reverses the order, as in the library dialog. */}
      <div className="inspector-rail-select-wrap">
        <select
          className="inspector-rail-select"
          aria-label="Sort favorites"
          title="Sort by"
          value={sortField}
          onChange={(e) => onSortFieldChange(e.target.value as FavoritesSortField)}
        >
          {FAVORITES_SORT_FIELDS.map((field) => (
            <option key={field} value={field}>
              {FAVORITES_SORT_FIELD_LABELS[field]}
            </option>
          ))}
        </select>
      </div>
      {sortField !== 'manual' ? (
        <button
          type="button"
          className="inspector-rail-button"
          title="Reverse the order"
          onClick={() => onSortDirectionChange(sortDirection === 'asc' ? 'desc' : 'asc')}
        >
          <CaretSortIcon width={14} height={14} aria-hidden />
          {favoritesSortDirectionLabel(sortField, sortDirection)}
        </button>
      ) : null}
    </div>
  );
}
