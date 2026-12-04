import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';

import { releaseGoogleFontPreviews } from '../fonts/googleFonts/googleFontPreview';
import { loadGoogleFontCatalog, type GoogleFontFamily } from '../fonts/googleFonts/googleFontsApi';
import { searchGoogleFonts } from '../fonts/googleFonts/googleFontSearch';
import { googleFontEntryName, type GoogleFontVariant } from '../fonts/googleFonts/googleFontVariants';
import { GoogleFontSpecimen } from './GoogleFontSpecimen';
import { GoogleFontSuggestion } from './GoogleFontSuggestion';
import { useModalDialog } from './useModalDialog';

/** How many families the list of suggestions shows at most. */
const MAX_SUGGESTIONS = 12;

export interface GoogleFontImportRequest {
  family: string;
  variants: GoogleFontVariant[];
  onProgress: (done: number, total: number) => void;
  signal: AbortSignal;
}

export interface GoogleFontImportResult {
  /** How many styles are now in the font list. */
  added: number;
  /** The names of the styles that could not be imported. */
  failed: string[];
}

interface GoogleFontImportDialogProps {
  /** The key for the Google Fonts API. */
  apiKey: string;
  /** The names of the entries of the font list, to mark the families that are already there. */
  existingFamilies: readonly string[];
  /**
   * The names of the entries that are bundled fonts. A style that would be
   * imported under one of these names cannot be added: it would sit beside the
   * bundled entry under the same name, and take its place on the canvas.
   */
  bundledFamilies: readonly string[];
  onClose: () => void;
  /**
   * Imports the given styles of a family. Rejects when nothing could be
   * imported at all; styles that failed on their own are in the result.
   */
  onImport: (request: GoogleFontImportRequest) => Promise<GoogleFontImportResult>;
}

type CatalogState =
  | { status: 'loading' }
  | { status: 'ready'; families: GoogleFontFamily[] }
  | { status: 'error' };

type ImportState =
  | { status: 'idle' }
  | { status: 'running'; done: number; total: number }
  | { status: 'failed'; message: string };

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Adds fonts from Google Fonts. A family is found by typing its name: the
 * matches are listed under the text box, each in its own typeface. Picking one
 * shows a line of text in each of its styles; "Add" then downloads the ticked
 * styles into the font list. Escape, Cancel and a click beside the dialog
 * close it, which also stops a download that is under way.
 */
export function GoogleFontImportDialog({
  apiKey,
  existingFamilies,
  bundledFamilies,
  onClose,
  onImport,
}: GoogleFontImportDialogProps) {
  const titleId = useId();
  const listId = useId();
  const statusId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Set by the arrow keys: the active suggestion is then brought into view. A
  // suggestion the pointer made active is under the pointer already.
  const scrollActiveIntoViewRef = useRef(false);

  const [catalog, setCatalog] = useState<CatalogState>({ status: 'loading' });
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<GoogleFontFamily | null>(null);
  const [checkedKeys, setCheckedKeys] = useState<ReadonlySet<string>>(new Set());
  const [activeIndex, setActiveIndex] = useState(0);
  const [importState, setImportState] = useState<ImportState>({ status: 'idle' });

  function close() {
    abortRef.current?.abort();
    onClose();
  }

  const handleDialogKeyDown = useModalDialog(dialogRef, close);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    let wanted = true;
    loadGoogleFontCatalog(apiKey).then(
      (families) => {
        if (wanted) {
          setCatalog({ status: 'ready', families });
        }
      },
      () => {
        if (wanted) {
          setCatalog({ status: 'error' });
        }
      },
    );
    return () => {
      wanted = false;
    };
  }, [apiKey, catalogAttempt]);

  // The previews live as long as the dialog; a download still running when it
  // goes is stopped.
  useEffect(
    () => () => {
      abortRef.current?.abort();
      releaseGoogleFontPreviews();
    },
    [],
  );

  const existingNames = useMemo(
    () => new Set(existingFamilies.map((name) => name.toLowerCase())),
    [existingFamilies],
  );
  /** Whether the font list has an entry that a style of `family` would be imported as. */
  function isInFontList(family: GoogleFontFamily) {
    return family.variants.some((variant) =>
      existingNames.has(googleFontEntryName(family.family, variant).toLowerCase()),
    );
  }

  const bundledNames = useMemo(
    () => new Set(bundledFamilies.map((name) => name.toLowerCase())),
    [bundledFamilies],
  );
  /** The styles of `family` that a bundled font already has the name of. */
  function bundledKeysOf(family: GoogleFontFamily) {
    return new Set(
      family.variants
        .filter((variant) =>
          bundledNames.has(googleFontEntryName(family.family, variant).toLowerCase()),
        )
        .map((variant) => variant.key),
    );
  }
  const pickedBundledKeys = picked ? bundledKeysOf(picked) : new Set<string>();

  const suggestions = useMemo(
    () =>
      catalog.status === 'ready' && !picked
        ? searchGoogleFonts(catalog.families, query, MAX_SUGGESTIONS)
        : [],
    [catalog, picked, query],
  );
  const showSuggestions = suggestions.length > 0;
  const activeSuggestionIndex = Math.min(activeIndex, suggestions.length - 1);
  const activeSuggestion = suggestions[activeSuggestionIndex];

  useEffect(() => {
    if (!scrollActiveIntoViewRef.current) {
      return;
    }
    scrollActiveIntoViewRef.current = false;
    document.getElementById(`${listId}-${activeSuggestionIndex}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeSuggestionIndex, listId]);
  const importing = importState.status === 'running';
  // A style ticked before a bundled font of its name was in the list is left out too.
  const checkedVariants = picked
    ? picked.variants.filter(
        (variant) => checkedKeys.has(variant.key) && !pickedBundledKeys.has(variant.key),
      )
    : [];

  function pick(family: GoogleFontFamily) {
    setPicked(family);
    setQuery(family.family);
    const bundledKeys = bundledKeysOf(family);
    setCheckedKeys(
      new Set(
        family.variants.map((variant) => variant.key).filter((key) => !bundledKeys.has(key)),
      ),
    );
    setImportState({ status: 'idle' });
  }

  function handleQueryChange(text: string) {
    setQuery(text);
    setActiveIndex(0);
    if (picked && text !== picked.family) {
      setPicked(null);
      setImportState({ status: 'idle' });
    }
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!showSuggestions) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      scrollActiveIntoViewRef.current = true;
      setActiveIndex(Math.min(activeSuggestionIndex + 1, suggestions.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      scrollActiveIntoViewRef.current = true;
      setActiveIndex(Math.max(activeSuggestionIndex - 1, 0));
    } else if (event.key === 'Enter' && activeSuggestion) {
      event.preventDefault();
      pick(activeSuggestion);
    }
  }

  function toggleVariant(key: string) {
    setCheckedKeys((current) => {
      const next = new Set(current);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });
  }

  async function handleAdd() {
    if (!picked || checkedVariants.length === 0 || importing) {
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    const total = checkedVariants.length;
    setImportState({ status: 'running', done: 0, total });
    try {
      const result = await onImport({
        family: picked.family,
        variants: checkedVariants,
        onProgress: (done) => {
          if (!controller.signal.aborted) {
            setImportState({ status: 'running', done, total });
          }
        },
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        return;
      }
      if (result.failed.length === 0) {
        onClose();
        return;
      }
      setImportState({
        status: 'failed',
        message:
          result.added === 0
            ? `${picked.family} could not be downloaded. Try again.`
            : `Added ${result.added} of ${total}. Could not download: ${result.failed.join(', ')}.`,
      });
    } catch (error) {
      if (!controller.signal.aborted) {
        setImportState({
          status: 'failed',
          message: errorMessage(error, `${picked.family} could not be downloaded.`),
        });
      }
    }
  }

  let status: string | null = null;
  if (catalog.status === 'loading') {
    status = 'Loading the list of Google Fonts…';
  } else if (importState.status === 'running') {
    status = `Downloading ${Math.min(importState.done + 1, importState.total)} of ${importState.total}…`;
  } else if (catalog.status === 'ready' && !picked && query.trim() !== '' && !showSuggestions) {
    status = `No Google font is called “${query.trim()}”.`;
  } else if (picked && pickedBundledKeys.size === picked.variants.length) {
    status = `${picked.family} is already a bundled font.`;
  } else if (pickedBundledKeys.size > 0) {
    status =
      pickedBundledKeys.size === 1
        ? '1 style is already a bundled font.'
        : `${pickedBundledKeys.size} styles are already bundled fonts.`;
  }

  return (
    <div
      className="library-backdrop google-font-backdrop"
      data-testid="google-font-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          close();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="library-dialog google-font-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={handleDialogKeyDown}
      >
        <h2 id={titleId} className="library-title">
          Import font from Google
        </h2>

        <div className="google-font-search">
          <input
            ref={inputRef}
            type="text"
            className="google-font-input"
            role="combobox"
            aria-label="Font name"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded={showSuggestions}
            aria-activedescendant={
              showSuggestions ? `${listId}-${activeSuggestionIndex}` : undefined
            }
            aria-describedby={statusId}
            autoComplete="off"
            spellCheck={false}
            placeholder="Playfair Display"
            disabled={importing}
            value={query}
            onChange={(event) => handleQueryChange(event.target.value)}
            onKeyDown={handleInputKeyDown}
          />
          {showSuggestions ? (
            <div
              id={listId}
              className="google-font-suggestions"
              role="listbox"
              aria-label="Matching fonts"
            >
              {suggestions.map((family, index) => (
                <GoogleFontSuggestion
                  key={family.family}
                  id={`${listId}-${index}`}
                  active={family === activeSuggestion}
                  alreadyImported={isInFontList(family)}
                  family={family}
                  onHover={() => {
                    scrollActiveIntoViewRef.current = false;
                    setActiveIndex(index);
                  }}
                  onPick={() => pick(family)}
                />
              ))}
            </div>
          ) : null}
        </div>

        {picked ? (
          <GoogleFontSpecimen
            key={picked.family}
            bundledKeys={pickedBundledKeys}
            checkedKeys={checkedKeys}
            disabled={importing}
            family={picked}
            onToggle={toggleVariant}
          />
        ) : null}

        {catalog.status === 'error' ? (
          <p className="google-font-message google-font-error" role="alert">
            Could not reach Google Fonts.{' '}
            <button
              type="button"
              className="library-button"
              onClick={() => {
                setCatalog({ status: 'loading' });
                setCatalogAttempt((attempt) => attempt + 1);
              }}
            >
              Try again
            </button>
          </p>
        ) : null}
        {importState.status === 'failed' ? (
          <p className="google-font-message google-font-error" role="alert">
            {importState.message}
          </p>
        ) : null}

        <div className="google-font-footer">
          <p id={statusId} className="google-font-message" role="status">
            {status}
          </p>
          <button type="button" className="library-button" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="library-button library-button-primary"
            disabled={!picked || checkedVariants.length === 0 || importing}
            onClick={() => {
              // It shows its own failures; a rejection is shown in the same place.
              handleAdd().catch((error: unknown) => {
                setImportState({ status: 'failed', message: errorMessage(error, 'The font could not be added.') });
              });
            }}
          >
            {checkedVariants.length > 1 ? `Add ${checkedVariants.length} fonts` : 'Add font'}
          </button>
        </div>
      </div>
    </div>
  );
}
