import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { refreshSetAside, reportFailure } from './appStatus';
import { restoreUploadedFontsForReferences } from './uploadedFontPersistence';
import type { DocumentFontReference, UploadedFont } from '../editor/document/documentTypes';
import { splitFontFamilyVariant } from '../editor/document/fontFamilyVariant';
import { toFontReference } from '../editor/fonts/fontModel';
import {
  loadFavoriteFonts,
  readFavoriteFonts,
  removeFavoriteFont,
  saveFavoriteFont,
  setAsideFavoriteFonts,
  type FavoriteFont,
} from '../editor/persistence/favoriteFontsService';
import { useEditorStore } from '../editor/state/store';
import { getErrorMessage } from './errorUtils';

/**
 * The imported font files behind the menu row called `name`: the files of the
 * font of that name, and of its weights when the row is a family ("Barlow":
 * "Barlow Light", "Barlow Black"), as the menu groups them. The available
 * fonts list a file once for each font it draws (a Bold file is also its
 * family's "<Family> Bold" entry), so every file is found by its family.
 */
export function collectImportedFontFiles(
  name: string,
  availableFonts: readonly UploadedFont[],
): DocumentFontReference[] {
  const familyKey = name.toLowerCase();
  return availableFonts
    .filter(
      (font) =>
        font.kind === 'uploaded' &&
        (font.family === name ||
          splitFontFamilyVariant(font.family).base.toLowerCase() === familyKey),
    )
    .map(toFontReference);
}

/** `favorites` with the row called `name` added, or removed if it was there. */
export function toggleFavoriteFontIn(
  favorites: readonly FavoriteFont[],
  name: string,
  files: DocumentFontReference[],
): FavoriteFont[] {
  return favorites.some((favorite) => favorite.name === name)
    ? favorites.filter((favorite) => favorite.name !== name)
    : [...favorites, { name, files }];
}

/**
 * `favorites` with the imported files now available added to each. A file
 * already recorded stays, whether or not it is available: it may not have
 * been loaded yet. Returns `favorites` itself when nothing is added.
 */
export function addImportedFontFiles(
  favorites: readonly FavoriteFont[],
  availableFonts: readonly UploadedFont[],
): readonly FavoriteFont[] {
  let changed = false;
  const next = favorites.map((favorite) => {
    const added = collectImportedFontFiles(favorite.name, availableFonts).filter(
      (file) =>
        !favorite.files.some(
          (known) => known.family === file.family && known.sourceName === file.sourceName,
        ),
    );
    if (added.length === 0) {
      return favorite;
    }
    changed = true;
    return { ...favorite, files: [...favorite.files, ...added] };
  });
  return changed ? next : favorites;
}

interface UseFavoriteFontsControllerParams {
  availableFonts: readonly UploadedFont[];
  registerAvailableFont: (font: UploadedFont) => void;
  setErrorMessage: (message: string | null) => void;
}

/**
 * The fonts starred in the font menu. They are kept in the browser, apart from
 * any canvas, one record each, by the name of their row in the menu.
 *
 * An imported font is otherwise stored only while a canvas or a favorite
 * object uses it. A starred one is stored for as long as it is starred: each
 * favorite records its imported files, which are kept in storage
 * (`useUploadedFontPersistence`) and loaded when the editor appears.
 *
 * The favorites are read when the editor appears; until then the menu shows
 * no stars. A stored favorite that cannot be read is set aside, never written
 * over. Favorites an older build kept in localStorage are copied in then, and
 * a payload of them that cannot be read is set aside, never deleted
 * (`setAsideStore`).
 */
export function useFavoriteFontsController({
  availableFonts,
  registerAvailableFont,
  setErrorMessage,
}: UseFavoriteFontsControllerParams) {
  // Null until the stored favorites have been read, and when they could not be.
  const [favoriteFonts, setFavoriteFonts] = useState<readonly FavoriteFont[] | null>(null);
  const [favoriteFontsReady, setFavoriteFontsReady] = useState(false);
  const [favoriteFontsComplete, setFavoriteFontsComplete] = useState(false);
  // What `favoriteFonts` is about to be: several changes can come before a render.
  const latestRef = useRef<readonly FavoriteFont[] | null>(null);
  // Writes run one at a time, in the order they were asked for.
  const writesRef = useRef<Promise<void>>(Promise.resolve());
  const pendingWritesRef = useRef(0);
  const restoredRef = useRef(false);
  // The listing of what was set aside, asked for by the read that set it aside.
  const listedRef = useRef<Promise<void>>(Promise.resolve());

  const show = useCallback((fonts: readonly FavoriteFont[]) => {
    latestRef.current = fonts;
    setFavoriteFonts(fonts);
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadFavoriteFonts().then(
      async (read) => {
        if (read.skipped > 0) {
          // A stored favorite font that could not be read was set aside as it
          // was read: list it for the banner, even when this read is
          // cancelled (StrictMode's first mount), as the read that is kept
          // finds nothing left to set aside. It is listed before the
          // favorites count as read, which lets the prune of imported fonts run.
          listedRef.current = refreshSetAside();
        }
        await listedRef.current;
        if (cancelled) {
          return;
        }
        show(read.fonts);
        setFavoriteFontsComplete(read.complete);
        setFavoriteFontsReady(true);
        if (read.unreadable) {
          setAsideFavoriteFonts(read.unreadable).then(refreshSetAside, (error: unknown) => {
            // Kept where it was, and still not copied over.
            console.warn('The favorite fonts that could not be read could not be set aside.', error);
            setErrorMessage(
              `Favorite fonts that could not be read could not be set aside: ${getErrorMessage(error, 'Unknown error.')}`,
            );
          });
        }
      },
      (error: unknown) => {
        if (cancelled) {
          return;
        }
        // The menu shows no stars, and none can be clicked.
        console.warn('The favorite fonts could not be read.', error);
        setErrorMessage(`Failed to load favorite fonts: ${getErrorMessage(error, 'Unknown error.')}`);
        setFavoriteFontsReady(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [setErrorMessage, show]);

  /**
   * Stores a change, after the ones before it. Once none is left to store,
   * shows the favorites as stored: with what another tab of the editor has
   * starred or unstarred since, and without a change that failed.
   */
  const store = useCallback(
    (write: () => Promise<void>) => {
      pendingWritesRef.current += 1;
      writesRef.current = writesRef.current.then(async () => {
        try {
          await write();
        } catch (error) {
          console.warn('The favorite fonts could not be stored.', error);
          setErrorMessage('The favorite fonts could not be saved in this browser.');
        }
        pendingWritesRef.current -= 1;
        try {
          const { fonts, skipped } = await readFavoriteFonts();
          if (skipped > 0) {
            // Stored since by another tab, it could not be read and was set aside.
            setFavoriteFontsComplete(false);
            refreshSetAside().catch(reportFailure('Failed to list what was set aside'));
          }
          if (pendingWritesRef.current === 0) {
            show(fonts);
          }
        } catch (error) {
          console.warn('The favorite fonts could not be read again.', error);
        }
      });
    },
    [setErrorMessage, show],
  );

  // An imported font that only a favorite refers to is not loaded with any
  // canvas: bring those back once, when the favorites have been read.
  useEffect(() => {
    if (favoriteFonts === null || restoredRef.current) {
      return;
    }
    restoredRef.current = true;
    const references = favoriteFonts.flatMap((favorite) => favorite.files);
    if (references.length === 0) {
      return;
    }
    void restoreUploadedFontsForReferences({
      references,
      availableFonts: useEditorStore.getState().editor.session.availableFonts,
      registerAvailableFont,
    }).catch((error: unknown) => {
      console.warn('Imported fonts of the favorite fonts could not be restored.', error);
    });
  }, [favoriteFonts, registerAvailableFont]);

  // A weight imported after its family was starred belongs to the favorite too.
  useEffect(() => {
    const current = latestRef.current;
    if (current === null) {
      return;
    }
    const next = addImportedFontFiles(current, availableFonts);
    if (next === current) {
      return;
    }
    show(next);
    const changed = next.filter((favorite, index) => favorite !== current[index]);
    store(async () => {
      for (const favorite of changed) {
        await saveFavoriteFont(favorite);
      }
    });
    // `favoriteFonts`: run once more when the favorites have been read.
  }, [availableFonts, favoriteFonts, show, store]);

  const toggleFavoriteFont = useCallback(
    (name: string) => {
      const current = latestRef.current;
      if (current === null) {
        // Not read: the menu shows no stars to click.
        return;
      }
      const files = collectImportedFontFiles(
        name,
        useEditorStore.getState().editor.session.availableFonts,
      );
      // The star turns into the opposite of what this tab shows. If another
      // tab already made that change, storing it again changes nothing.
      const wasFavorite = current.some((favorite) => favorite.name === name);
      show(toggleFavoriteFontIn(current, name, files));
      store(() => (wasFavorite ? removeFavoriteFont(name) : saveFavoriteFont({ name, files })));
    },
    [show, store],
  );

  const favoriteFontNames = useMemo(
    () => favoriteFonts?.map((favorite) => favorite.name) ?? null,
    [favoriteFonts],
  );
  const favoriteFontFiles = useMemo(
    () => favoriteFonts?.flatMap((favorite) => favorite.files) ?? [],
    [favoriteFonts],
  );

  return {
    favoriteFontFiles,
    /** The names of the starred rows; null until they have been read, and when they could not be. */
    favoriteFontNames,
    /**
     * False when the stored favorites could not all be read: they may keep
     * imported files that `favoriteFontFiles` does not list.
     */
    favoriteFontsComplete,
    /** The stored favorites have been read, or have failed to be. */
    favoriteFontsReady,
    toggleFavoriteFont,
  };
}
