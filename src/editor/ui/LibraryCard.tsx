import { CopyIcon, DownloadIcon, Pencil1Icon, TrashIcon } from '@radix-ui/react-icons';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';

import type { DocumentLibraryEntry } from '../persistence/documentLibraryService';
import type { LibrarySortField } from './librarySort';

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

export function LibraryCard({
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
