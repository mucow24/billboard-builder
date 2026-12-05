import { create } from 'zustand';

import { refreshSetAside, reportError, reportFailure } from './appStatus';
import { getErrorMessage } from './errorUtils';
import { buildDefaultFavoriteName, instantiateFavoriteNodes, uniquifyFavoriteName } from './favoriteLibrary';
import { restoreUploadedFontsForReferences } from './uploadedFontPersistence';
import { buildFavoriteSelectionPayload, summarizeFavoriteNodes } from '../document/favoriteLibrary';
import type { DocumentFontReference, UploadedFont } from '../document/documentTypes';
import { splitFontFamilyVariant } from '../document/fontFamilyVariant';
import { toFontReference } from '../fonts/fontModel';
import {
  defaultFavoriteLibraryService,
  type FavoritesChange,
  type StoredFavorite,
} from '../persistence/favoriteLibraryService';
import {
  loadFavoriteFonts,
  readFavoriteFonts,
  removeFavoriteFont,
  saveFavoriteFont,
  setAsideFavoriteFonts,
  type FavoriteFont,
} from '../persistence/favoriteFontsService';
import { useEditorStore } from '../state/store';

/**
 * The favorites: the objects saved from the canvas (Favorites tab) and the
 * fonts starred in the font menu. Both are kept in the browser, one record
 * each, apart from any canvas, and read when the editor appears
 * (`startFavorites`). A stored favorite that cannot be read is set aside,
 * never written over; favorites an older build kept in localStorage are
 * copied in then, and a payload of them that cannot be read is set aside,
 * never deleted (`setAsideStore`).
 *
 * An imported font is otherwise stored only while a canvas or a favorite uses
 * it. A favorite keeps the imported files it needs, which are kept in storage
 * (`useUploadedFontPersistence`) and loaded when the editor appears.
 */
export interface FavoritesState {
  /** The favorite objects as stored, in their order. Each change is shown once it is stored. */
  favorites: StoredFavorite[];
  /** The favorite objects have been read, or have failed to be. */
  favoritesReady: boolean;
  /** False when the stored favorite objects could not all be read: there may be some, and fonts they keep, not listed. */
  favoritesComplete: boolean;
  /** The starred font rows; null until they have been read, and when they could not be (the menu shows no stars). */
  favoriteFonts: readonly FavoriteFont[] | null;
  /** The starred fonts have been read, or have failed to be. */
  favoriteFontsReady: boolean;
  /** False when the starred fonts could not all be read: they may keep imported files not listed. */
  favoriteFontsComplete: boolean;
}

function createInitialState(): FavoritesState {
  return {
    favorites: [],
    favoritesReady: false,
    favoritesComplete: false,
    favoriteFonts: null,
    favoriteFontsReady: false,
    favoriteFontsComplete: false,
  };
}

export const useFavorites = create<FavoritesState>(createInitialState);

// The favorite objects as stored: what the next change starts from. Changes run
// one at a time, after the favorites have been read (`queue`), and each is
// shown only once it is stored, so none starts from a list that is not. Null
// while they have not been read, and for good when they could not be: a change
// then would store an order over the one that was never read.
let stored: StoredFavorite[] | null = null;
// Why the favorites could not be read: said again when a change is refused.
let loadError: string | null = null;
let queue: Promise<unknown> = Promise.resolve();
// How often each favorite was inserted, so each copy lands a step further on.
let insertCounts: Record<string, number> = {};
// Writes of starred fonts run one at a time, in the order they were asked for.
let fontWrites: Promise<void> = Promise.resolve();
let pendingFontWrites = 0;
let fontFilesRestored = false;
// The listings of what was set aside, asked for by the read that set it aside.
let favoritesListed: Promise<void> = Promise.resolve();
let fontsListed: Promise<void> = Promise.resolve();

/** @internal Puts the favorites back as the app starts, between tests. */
export function resetFavorites() {
  useFavorites.setState(createInitialState(), true);
  stored = null;
  loadError = null;
  queue = Promise.resolve();
  insertCounts = {};
  fontWrites = Promise.resolve();
  pendingFontWrites = 0;
  fontFilesRestored = false;
  favoritesListed = Promise.resolve();
  fontsListed = Promise.resolve();
}

/** The names of the starred font rows; null until they have been read, and when they could not be. */
export function favoriteFontNamesOf(favoriteFonts: readonly FavoriteFont[] | null): readonly string[] | null {
  return favoriteFonts?.map((favorite) => favorite.name) ?? null;
}

/** The imported font files the starred rows keep. */
export function favoriteFontFilesOf(favoriteFonts: readonly FavoriteFont[] | null): DocumentFontReference[] {
  return favoriteFonts?.flatMap((favorite) => favorite.files) ?? [];
}

function availableFonts() {
  return useEditorStore.getState().editor.session.availableFonts;
}

/**
 * Reads the favorites, once the editor appears, and keeps the starred fonts'
 * imported files up to date with the fonts available, until the returned
 * function is called. A read whose stop came first changes nothing (StrictMode's
 * first mount), but what it set aside is listed all the same.
 */
export function startFavorites(): () => void {
  let cancelled = false;
  queue = defaultFavoriteLibraryService.load().then(
    async ({ favorites, skipped, unreadable }) => {
      if (skipped > 0) {
        // Set aside as they were read: list them for the banner, even when
        // this read is cancelled, as the read that is kept finds nothing left
        // to set aside. They are listed before the favorites count as read,
        // which lets the prune of imported fonts run.
        favoritesListed = refreshSetAside();
      }
      await favoritesListed;
      if (cancelled) {
        return;
      }
      stored = favorites;
      useFavorites.setState({
        favorites,
        favoritesComplete: skipped === 0 && unreadable.length === 0,
        favoritesReady: true,
      });
      // Never deleted: set aside, and kept until the user discards it.
      for (const payload of unreadable) {
        defaultFavoriteLibraryService.setAside(payload).then(refreshSetAside, (error: unknown) => {
          // Kept where it was, and still not copied over.
          console.warn('The favorites that could not be read could not be set aside.', error);
          reportError(
            `Favorites that could not be read could not be set aside: ${getErrorMessage(error, 'Unknown error.')}`,
          );
        });
      }
    },
    (error: unknown) => {
      if (cancelled) {
        return;
      }
      loadError = `Failed to load favorites library: ${getErrorMessage(error, 'Unknown error.')}`;
      reportError(loadError);
      useFavorites.setState({ favoritesReady: true });
    },
  );

  loadFavoriteFonts().then(
    async (read) => {
      if (read.skipped > 0) {
        // As for the favorite objects above.
        fontsListed = refreshSetAside();
      }
      await fontsListed;
      if (cancelled) {
        return;
      }
      useFavorites.setState({
        favoriteFonts: read.fonts,
        favoriteFontsComplete: read.complete,
        favoriteFontsReady: true,
      });
      restoreFavoriteFontFiles();
      addAvailableFontFiles();
      if (read.unreadable) {
        setAsideFavoriteFonts(read.unreadable).then(refreshSetAside, (error: unknown) => {
          // Kept where it was, and still not copied over.
          console.warn('The favorite fonts that could not be read could not be set aside.', error);
          reportError(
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
      reportError(`Failed to load favorite fonts: ${getErrorMessage(error, 'Unknown error.')}`);
      useFavorites.setState({ favoriteFontsReady: true });
    },
  );

  // A weight imported after its family was starred belongs to the favorite too.
  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (state.editor.session.availableFonts !== previous.editor.session.availableFonts) {
      addAvailableFontFiles();
    }
  });
  return () => {
    cancelled = true;
    unsubscribe();
  };
}

/**
 * Runs `change`, once the changes before it are done, on the favorites as
 * stored: it returns the favorites it makes and what to store for them. They
 * are shown once stored. Resolves with false when they could not be stored,
 * after saying so with `failure`, and refuses every change after the
 * favorites failed to load, saying that again.
 */
function changeFavorites(
  change: (current: StoredFavorite[]) => { next: StoredFavorite[]; stored: FavoritesChange } | null,
  failure: string,
): Promise<boolean> {
  const run = queue.then(async () => {
    const current = stored;
    if (current === null) {
      if (loadError !== null) {
        reportError(loadError);
      }
      return false;
    }
    let planned: ReturnType<typeof change>;
    try {
      planned = change(current);
      if (!planned) {
        return false;
      }
      await defaultFavoriteLibraryService.save(planned.stored);
    } catch (error) {
      reportError(`${failure}: ${getErrorMessage(error, 'Unknown error.')}`);
      return false;
    }
    stored = planned.next;
    useFavorites.setState({ favorites: planned.next });
    return true;
  });
  queue = run;
  return run;
}

/** Stores the selection as a new favorite. Resolves with whether it was stored. */
export function saveSelectionAsFavorite(): Promise<boolean> {
  const { document, session } = useEditorStore.getState().editor;
  const payload = buildFavoriteSelectionPayload(document, session.selectedNodeIds);
  if (payload.nodes.length === 0) {
    return Promise.resolve(false);
  }

  return changeFavorites((current) => {
    const now = new Date().toISOString();
    const { previewColors } = summarizeFavoriteNodes(payload.nodes);
    const nextFavorite: StoredFavorite = {
      id: crypto.randomUUID(),
      name: uniquifyFavoriteName(buildDefaultFavoriteName(payload.nodes), current),
      color: previewColors[0] || '#334155',
      nodes: payload.nodes,
      fonts: payload.fonts,
      createdAt: now,
      updatedAt: now,
    };
    const next = [...current, nextFavorite];
    return { next, stored: { put: [nextFavorite], order: next.map((favorite) => favorite.id) } };
  }, 'Failed to save favorite');
}

/** Changes the favorite `favoriteId` with `update`, storing only that favorite. */
function updateFavorite(
  favoriteId: string,
  update: (favorite: StoredFavorite) => StoredFavorite,
  failure: string,
): Promise<boolean> {
  return changeFavorites((current) => {
    const favorite = current.find((entry) => entry.id === favoriteId);
    if (!favorite) {
      return null;
    }
    const updated = update(favorite);
    return {
      next: current.map((entry) => (entry === favorite ? updated : entry)),
      stored: { put: [updated] },
    };
  }, failure);
}

/** Puts a copy of the favorite on the canvas, selected, a step further on each time. */
export async function insertFavorite(favoriteId: string) {
  const favorite = useFavorites.getState().favorites.find((entry) => entry.id === favoriteId);
  if (!favorite) {
    return;
  }

  // A font that cannot be restored is missing, as in a file opened without
  // it: the favorite is inserted all the same.
  let restoredFamilies = new Set<string>();
  let fontsRestored = true;
  try {
    restoredFamilies = await restoreUploadedFontsForReferences(favorite.fonts);
  } catch (error) {
    fontsRestored = false;
    console.warn('The imported fonts of a favorite could not be restored.', error);
  }

  const nextInsertCount = (insertCounts[favoriteId] ?? 0) + 1;
  insertCounts[favoriteId] = nextInsertCount;
  const insertedNodes = instantiateFavoriteNodes(favorite.nodes, nextInsertCount);

  const availableFamilies = new Set(availableFonts().map((font) => font.family));
  useEditorStore.getState().dispatch({
    type: 'transaction',
    actions: [
      { type: 'insert_nodes', nodes: insertedNodes },
      ...favorite.fonts
        .filter((font) => availableFamilies.has(font.family) || restoredFamilies.has(font.family))
        .map((font) => ({ type: 'register_font' as const, font })),
      { type: 'select_nodes', nodeIds: insertedNodes.map((node) => node.id) },
    ],
  });
  if (!fontsRestored) {
    reportError('The imported fonts of this favorite could not be loaded.');
  }
}

export function deleteFavorite(favoriteId: string): Promise<boolean> {
  return changeFavorites((current) => {
    const next = current.filter((favorite) => favorite.id !== favoriteId);
    if (next.length === current.length) {
      return null;
    }
    return {
      next,
      stored: { remove: [favoriteId], order: next.map((favorite) => favorite.id) },
    };
  }, 'Failed to delete favorite').then((deleted) => {
    if (deleted) {
      delete insertCounts[favoriteId];
    }
    return deleted;
  });
}

export function renameFavorite(favoriteId: string, name: string): Promise<boolean> {
  return updateFavorite(
    favoriteId,
    (favorite) => ({ ...favorite, name, updatedAt: new Date().toISOString() }),
    'Failed to rename favorite',
  );
}

/**
 * Moves the favorite `favoriteId` to just before `beforeId`, or to the end
 * when that is null or no longer stored. Named by id, not by position: a
 * change queued before this one may not be on screen yet, so the positions
 * the user saw need not be the stored ones, and would move the wrong one.
 */
export function reorderFavorite(favoriteId: string, beforeId: string | null): Promise<boolean> {
  if (favoriteId === beforeId) {
    return Promise.resolve(false);
  }
  return changeFavorites((current) => {
    const moved = current.find((favorite) => favorite.id === favoriteId);
    if (!moved) {
      return null;
    }
    const next = current.filter((favorite) => favorite !== moved);
    const beforeIndex = next.findIndex((favorite) => favorite.id === beforeId);
    next.splice(beforeIndex === -1 ? next.length : beforeIndex, 0, moved);
    if (next.every((favorite, index) => favorite === current[index])) {
      return null;
    }
    return { next, stored: { order: next.map((favorite) => favorite.id) } };
  }, 'Failed to reorder favorites');
}

export function recolorFavorite(favoriteId: string, color: string): Promise<boolean> {
  return updateFavorite(
    favoriteId,
    (favorite) => ({ ...favorite, color, updatedAt: new Date().toISOString() }),
    'Failed to update favorite color',
  );
}

/**
 * The imported font files behind the menu row called `name`: the files of the
 * font of that name, and of its weights when the row is a family ("Barlow":
 * "Barlow Light", "Barlow Black"), as the menu groups them. The available
 * fonts list a file once for each font it draws (a Bold file is also its
 * family's "<Family> Bold" entry), so every file is found by its family.
 */
export function collectImportedFontFiles(
  name: string,
  fonts: readonly UploadedFont[],
): DocumentFontReference[] {
  const familyKey = name.toLowerCase();
  return fonts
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
  fonts: readonly UploadedFont[],
): readonly FavoriteFont[] {
  let changed = false;
  const next = favorites.map((favorite) => {
    const added = collectImportedFontFiles(favorite.name, fonts).filter(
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

/**
 * Stores a change of the starred fonts, after the ones before it. Once none
 * is left to store, shows them as stored: with what another tab of the editor
 * has starred or unstarred since, and without a change that failed.
 */
function storeFavoriteFonts(write: () => Promise<void>) {
  pendingFontWrites += 1;
  fontWrites = fontWrites.then(async () => {
    try {
      await write();
    } catch (error) {
      console.warn('The favorite fonts could not be stored.', error);
      reportError('The favorite fonts could not be saved in this browser.');
    }
    pendingFontWrites -= 1;
    try {
      const { fonts, skipped } = await readFavoriteFonts();
      if (skipped > 0) {
        // Stored since by another tab, it could not be read and was set aside.
        useFavorites.setState({ favoriteFontsComplete: false });
        refreshSetAside().catch(reportFailure('Failed to list what was set aside'));
      }
      if (pendingFontWrites === 0) {
        useFavorites.setState({ favoriteFonts: fonts });
      }
    } catch (error) {
      console.warn('The favorite fonts could not be read again.', error);
    }
  });
}

/**
 * An imported font that only a starred row refers to is not loaded with any
 * canvas: bring those back once, when the starred fonts have been read.
 */
function restoreFavoriteFontFiles() {
  const references = favoriteFontFilesOf(useFavorites.getState().favoriteFonts);
  if (fontFilesRestored) {
    return;
  }
  fontFilesRestored = true;
  if (references.length === 0) {
    return;
  }
  restoreUploadedFontsForReferences(references).catch((error: unknown) => {
    console.warn('Imported fonts of the favorite fonts could not be restored.', error);
  });
}

/** Records with each starred row the imported files of it that are available now. */
function addAvailableFontFiles() {
  const current = useFavorites.getState().favoriteFonts;
  if (current === null) {
    return;
  }
  const next = addImportedFontFiles(current, availableFonts());
  if (next === current) {
    return;
  }
  useFavorites.setState({ favoriteFonts: next });
  const changed = next.filter((favorite, index) => favorite !== current[index]);
  storeFavoriteFonts(async () => {
    for (const favorite of changed) {
      await saveFavoriteFont(favorite);
    }
  });
}

/**
 * The star of the font menu row called `name`. Resolves, and never rejects,
 * once this star's write and every star write before it have settled: stored,
 * or failed and said so on the app's error surface (`storeFavoriteFonts`), and
 * then read back. The stars show the favorites as stored only if that read
 * succeeded and no later star write is still pending; otherwise they keep
 * what this tab set until the last pending write has been read back.
 */
export function toggleFavoriteFont(name: string): Promise<void> {
  const current = useFavorites.getState().favoriteFonts;
  if (current === null) {
    // Not read: the menu shows no stars to click.
    return Promise.resolve();
  }
  const files = collectImportedFontFiles(name, availableFonts());
  // The star turns into the opposite of what this tab shows. If another
  // tab already made that change, storing it again changes nothing.
  const wasFavorite = current.some((favorite) => favorite.name === name);
  useFavorites.setState({ favoriteFonts: toggleFavoriteFontIn(current, name, files) });
  storeFavoriteFonts(() => (wasFavorite ? removeFavoriteFont(name) : saveFavoriteFont({ name, files })));
  return fontWrites;
}
