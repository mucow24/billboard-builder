import type { DocumentLibraryEntry } from '../persistence/documentLibraryService';
import { normalizeForSearch } from './searchText';

/** What the library can be sorted by. */
export type LibrarySortField = 'opened' | 'saved' | 'created' | 'name';
export type LibrarySortDirection = 'asc' | 'desc';

export const LIBRARY_SORT_FIELDS: readonly LibrarySortField[] = ['opened', 'saved', 'created', 'name'];

export const LIBRARY_SORT_FIELD_LABELS: Record<LibrarySortField, string> = {
  opened: 'Date opened',
  saved: 'Date saved',
  created: 'Date created',
  name: 'Name',
};

/**
 * When a document was last opened, for sorting. One never opened since the
 * library kept that date counts from its last save: it was open then.
 */
export function lastOpenedAt(entry: DocumentLibraryEntry): number {
  return entry.openedAt ?? entry.updatedAt;
}

/** The order a field starts in when it is picked: A to Z for names, newest first for dates. */
export function defaultLibrarySortDirection(field: LibrarySortField): LibrarySortDirection {
  return field === 'name' ? 'asc' : 'desc';
}

/** The order in words: "A to Z", "Newest first"... */
export function librarySortDirectionLabel(
  field: LibrarySortField,
  direction: LibrarySortDirection,
): string {
  if (field === 'name') {
    return direction === 'asc' ? 'A to Z' : 'Z to A';
  }
  return direction === 'desc' ? 'Newest first' : 'Oldest first';
}

function compareEntries(
  a: DocumentLibraryEntry,
  b: DocumentLibraryEntry,
  field: LibrarySortField,
): number {
  switch (field) {
    case 'name':
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
    case 'created':
      return a.createdAt - b.createdAt;
    case 'saved':
      return a.updatedAt - b.updatedAt;
    case 'opened':
      return lastOpenedAt(a) - lastOpenedAt(b);
  }
}

export interface LibraryFilterSortOptions {
  entries: readonly DocumentLibraryEntry[];
  /** Keeps the entries whose name contains it, ignoring case and accents. Blank keeps all. */
  query: string;
  field: LibrarySortField;
  direction: LibrarySortDirection;
}

/**
 * The entries to show, in the order to show them. Entries that tie keep the
 * order they were given in, whichever the direction.
 */
export function filterAndSortLibraryEntries({
  entries,
  query,
  field,
  direction,
}: LibraryFilterSortOptions): DocumentLibraryEntry[] {
  const needle = normalizeForSearch(query.trim());
  const filtered = needle
    ? entries.filter((entry) => normalizeForSearch(entry.name).includes(needle))
    : [...entries];
  const sign = direction === 'asc' ? 1 : -1;
  return filtered.sort((a, b) => sign * compareEntries(a, b, field));
}
