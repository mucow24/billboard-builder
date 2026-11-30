import {
  CaretSortIcon,
  CopyIcon,
  Cross2Icon,
  DownloadIcon,
  MagnifyingGlassIcon,
  Pencil1Icon,
  TrashIcon,
} from '@radix-ui/react-icons';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';

import type { DocumentLibraryEntry } from '../persistence/documentLibraryService';
import {
  filterAndSortLibraryEntries,
  LIBRARY_SORT_FIELD_LABELS,
  LIBRARY_SORT_FIELDS,
  type LibrarySortField,
  librarySortDirectionLabel,
} from './librarySort';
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

/** The local time of `timestamp` as YYYY-MM-DD HH:MM: short enough to share a line with the card's buttons. */
function formatSavedDate(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

/** The full local date and time of `timestamp`, for the tooltip of the short date. */
function formatSavedAt(timestamp: number): string {
  return new Date(timestamp).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * The date a card shows for `field`, with its label. A document with no date of
 * opening shows its last save, which is what sorting by opening uses for it.
 */
function cardDate(entry: DocumentLibraryEntry, field: LibrarySortField): [string, number] {
  if (field === 'created') {
    return ['Created', entry.createdAt];
  }
  if (field === 'opened' && entry.openedAt !== undefined) {
    return ['Opened', entry.openedAt];
  }
  return ['Saved', entry.updatedAt];
}

interface LibraryCardProps {
  entry: DocumentLibraryEntry;
  /** The preview image as a data URL; undefined when there is none, or it has not been read yet. */
  preview: string | undefined;
  /** Which date the card shows: the one the library is sorted by, or the last save while sorted by name. */
  shownDate: LibrarySortField;
  isCurrent: boolean;
  hasUnsavedChanges: boolean;
  onOpen: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onExportJson: () => void;
}

function LibraryCard({
  entry,
  preview,
  shownDate,
  isCurrent,
  hasUnsavedChanges,
  onOpen,
  onRename,
  onDelete,
  onDuplicate,
  onExportJson,
}: LibraryCardProps) {
  const [mode, setMode] = useState<'idle' | 'renaming' | 'confirming-delete'>('idle');
  const [draftName, setDraftName] = useState(entry.name);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const renameButtonRef = useRef<HTMLButtonElement | null>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement | null>(null);
  const deleteButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousModeRef = useRef(mode);
  const [dateLabel, shownTimestamp] = cardDate(entry, shownDate);

  useEffect(() => {
    const previousMode = previousModeRef.current;
    previousModeRef.current = mode;
    if (mode === 'renaming') {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    } else if (mode === 'confirming-delete') {
      cancelDeleteRef.current?.focus();
    } else if (
      document.activeElement === document.body ||
      document.activeElement === null
    ) {
      // The field or button that had the focus is gone: put the focus back on
      // the button that brought it up, so the keyboard stays in the dialog.
      if (previousMode === 'renaming') {
        renameButtonRef.current?.focus();
      } else if (previousMode === 'confirming-delete') {
        deleteButtonRef.current?.focus();
      }
    }
  }, [mode]);

  function beginRename() {
    setDraftName(entry.name);
    setMode('renaming');
  }

  function commitRename() {
    setMode('idle');
    const nextName = draftName.trim();
    if (nextName.length > 0 && nextName !== entry.name) {
      onRename(nextName);
    }
  }

  function handleRenameKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitRename();
    } else if (event.key === 'Escape') {
      // Only leaves the name field: the dialog stays open.
      event.preventDefault();
      event.stopPropagation();
      setMode('idle');
    }
  }

  function handleConfirmKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setMode('idle');
    }
  }

  return (
    <li className="library-card" data-testid="library-card" data-current={isCurrent || undefined}>
      <button
        type="button"
        className="library-card-preview"
        aria-label={`Open ${entry.name}`}
        title={isCurrent ? 'This canvas is open' : `Open ${entry.name}`}
        onClick={onOpen}
      >
        {preview ? (
          <img className="library-card-image" src={preview} alt="" draggable={false} />
        ) : (
          <span className="library-card-no-preview">No preview</span>
        )}
        {isCurrent ? (
          <span className="library-card-badge">{hasUnsavedChanges ? 'Open, unsaved changes' : 'Open'}</span>
        ) : null}
      </button>

      <div className="library-card-name-row">
        {mode === 'renaming' ? (
          <input
            ref={renameInputRef}
            className="library-card-name-input"
            aria-label={`New name for ${entry.name}`}
            type="text"
            value={draftName}
            onChange={(event) => setDraftName(event.target.value)}
            onBlur={commitRename}
            onKeyDown={handleRenameKeyDown}
          />
        ) : (
          <span className="library-card-name" title={entry.name}>
            {entry.name}
          </span>
        )}
      </div>

      {mode === 'confirming-delete' ? (
        <div
          className="library-card-confirm"
          role="group"
          aria-label={`Delete ${entry.name}?`}
          onKeyDown={handleConfirmKeyDown}
        >
          <span className="library-card-confirm-text">Delete for good?</span>
          <button type="button" className="library-button library-button-danger" onClick={onDelete}>
            Delete
          </button>
          <button
            ref={cancelDeleteRef}
            type="button"
            className="library-button"
            onClick={() => setMode('idle')}
          >
            Cancel
          </button>
        </div>
      ) : (
        <div className="library-card-footer">
          <span className="library-card-date" title={`${dateLabel} ${formatSavedAt(shownTimestamp)}`}>
            {dateLabel} {formatSavedDate(shownTimestamp)}
          </span>
          <div className="library-card-actions">
            <button
              ref={renameButtonRef}
              type="button"
              className="library-icon-button"
              aria-label={`Rename ${entry.name}`}
              title="Rename"
              onClick={beginRename}
            >
              <Pencil1Icon width={15} height={15} />
            </button>
            <button
              type="button"
              className="library-icon-button"
              aria-label={`Duplicate ${entry.name}`}
              title="Duplicate"
              onClick={onDuplicate}
            >
              <CopyIcon width={15} height={15} />
            </button>
            <button
              type="button"
              className="library-icon-button"
              aria-label={`Export ${entry.name} as JSON`}
              title="Export as JSON"
              onClick={onExportJson}
            >
              <DownloadIcon width={15} height={15} />
            </button>
            <button
              ref={deleteButtonRef}
              type="button"
              className="library-icon-button library-icon-button-danger"
              aria-label={`Delete ${entry.name}`}
              title="Delete"
              onClick={() => setMode('confirming-delete')}
            >
              <TrashIcon width={15} height={15} />
            </button>
          </div>
        </div>
      )}
    </li>
  );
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
