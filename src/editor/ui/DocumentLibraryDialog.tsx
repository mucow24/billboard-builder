import { CaretSortIcon, Cross2Icon, MagnifyingGlassIcon } from '@radix-ui/react-icons';
import { type KeyboardEvent, useId, useMemo, useRef, useState } from 'react';

import type { DocumentLibraryEntry } from '../persistence/documentLibraryService';
import {
  filterAndSortLibraryEntries,
  LIBRARY_SORT_FIELD_LABELS,
  LIBRARY_SORT_FIELDS,
  type LibrarySortField,
  librarySortDirectionLabel,
} from './librarySort';
import { LibraryCard } from './LibraryCard';
import { useLibrarySortPreference } from './useLibrarySortPreference';
import { useModalDialog } from './useModalDialog';

interface DocumentLibraryDialogProps {
  /** The documents in the library. The dialog sorts them as the user chose. */
  entries: DocumentLibraryEntry[];
  /** False when the library could not be read, or not all of it: `entries` may be missing documents. */
  entriesKnown: boolean;
  /** The preview images read so far, as data URLs, by document id. */
  previews: Readonly<Record<string, string>>;
  /** The id of the document open in the editor. */
  currentDocumentId: string;
  /** The open document has changes that its library entry does not show yet. */
  currentDocumentHasUnsavedChanges: boolean;
  onClose: () => void;
  onOpen: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
  onExportJson: (id: string) => void;
}

/**
 * The library: every saved document as a card with a preview, to open, rename,
 * duplicate, export or delete. A modal dialog: it closes on Escape, on its close button
 * and on a click beside it.
 */
export function DocumentLibraryDialog({
  entries,
  entriesKnown,
  previews,
  currentDocumentId,
  currentDocumentHasUnsavedChanges,
  onClose,
  onOpen,
  onRename,
  onDelete,
  onDuplicate,
  onExportJson,
}: DocumentLibraryDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const sort = useLibrarySortPreference();

  const handleKeyDown = useModalDialog(dialogRef, onClose);

  const visibleEntries = useMemo(
    () =>
      filterAndSortLibraryEntries({
        entries,
        query,
        field: sort.field,
        direction: sort.direction,
      }),
    [entries, query, sort.field, sort.direction],
  );
  const filtering = query.trim().length > 0;
  const canvasCount = entries.length === 1 ? '1 canvas' : `${entries.length} canvases`;

  function clearSearch() {
    setQuery('');
    searchInputRef.current?.focus();
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape' && query.length > 0) {
      // Only clears the search: the dialog stays open.
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
    }
  }

  return (
    <div
      className="library-backdrop document-library-backdrop"
      data-testid="library-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="library-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <header className="library-header">
          <h2 id={titleId} className="library-title">
            Library
          </h2>
          <span className="library-count">
            {filtering ? `${visibleEntries.length} of ${canvasCount}` : canvasCount}
          </span>
          {entries.length > 0 ? (
            <div className="library-toolbar" role="search">
              <div className="library-search">
                <MagnifyingGlassIcon className="library-search-icon" width={14} height={14} aria-hidden />
                <input
                  ref={searchInputRef}
                  type="search"
                  className="library-search-input"
                  aria-label="Search canvases by name"
                  placeholder="Search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={handleSearchKeyDown}
                />
                {query.length > 0 ? (
                  <button
                    type="button"
                    className="library-search-clear"
                    aria-label="Clear search"
                    title="Clear search"
                    onClick={clearSearch}
                  >
                    <Cross2Icon width={12} height={12} />
                  </button>
                ) : null}
              </div>
              <select
                className="library-sort-select"
                aria-label="Sort by"
                title="Sort by"
                value={sort.field}
                onChange={(event) => sort.setField(event.target.value as LibrarySortField)}
              >
                {LIBRARY_SORT_FIELDS.map((field) => (
                  <option key={field} value={field}>
                    {LIBRARY_SORT_FIELD_LABELS[field]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="library-button library-sort-direction"
                title="Reverse the order"
                onClick={sort.reverse}
              >
                <CaretSortIcon width={15} height={15} aria-hidden />
                {librarySortDirectionLabel(sort.field, sort.direction)}
              </button>
            </div>
          ) : null}
          <button
            type="button"
            className="library-icon-button library-close"
            aria-label="Close library"
            title="Close"
            onClick={onClose}
          >
            <Cross2Icon width={16} height={16} />
          </button>
        </header>

        {!entriesKnown ? (
          <p className="library-notice" role="alert">
            {entries.length === 0
              ? 'The library could not be read.'
              : 'Part of the library could not be read. Some canvases may be missing from this list.'}
          </p>
        ) : null}
        {entries.length === 0 ? (
          entriesKnown ? (
            <p className="library-empty">
              Nothing saved yet. Canvas &gt; Save &gt; To library puts the open canvas here.
            </p>
          ) : null
        ) : visibleEntries.length === 0 ? (
          <p className="library-empty" role="status">
            No canvas names match &quot;{query.trim()}&quot;.
          </p>
        ) : (
          <ul className="library-grid" aria-label="Saved canvases">
            {visibleEntries.map((entry) => (
              <LibraryCard
                key={entry.id}
                entry={entry}
                preview={previews[entry.id]}
                shownDate={sort.field}
                isCurrent={entry.id === currentDocumentId}
                hasUnsavedChanges={currentDocumentHasUnsavedChanges}
                onOpen={() => onOpen(entry.id)}
                onRename={(name) => onRename(entry.id, name)}
                onDelete={() => onDelete(entry.id)}
                onDuplicate={() => onDuplicate(entry.id)}
                onExportJson={() => onExportJson(entry.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
