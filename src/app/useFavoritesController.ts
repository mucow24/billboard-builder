import { useEffect, useRef, useState } from 'react';

import { refreshSetAside } from './appStatus';
import {
  buildDefaultFavoriteName,
  instantiateFavoriteNodes,
  uniquifyFavoriteName,
} from './favoriteLibrary';
import { restoreUploadedFontsForReferences } from './uploadedFontPersistence';
import { buildFavoriteSelectionPayload, summarizeFavoriteNodes } from '../editor/document/favoriteLibrary';
import {
  defaultFavoriteLibraryService,
  type FavoritesChange,
  type StoredFavorite,
} from '../editor/persistence/favoriteLibraryService';
import type { EditorStoreState } from '../editor/state/store';
import type { ProjectDocument, UploadedFont } from '../editor/document/documentTypes';

import { getErrorMessage } from './errorUtils';

interface UseFavoritesControllerParams {
  applyTransaction: EditorStoreState['applyTransaction'];
  availableFonts: UploadedFont[];
  document: ProjectDocument;
  registerAvailableFont: (font: UploadedFont) => void;
  selectedNodeIds: string[];
  setErrorMessage: (message: string | null) => void;
}

export function useFavoritesController({
  applyTransaction,
  availableFonts,
  document,
  registerAvailableFont,
  selectedNodeIds,
  setErrorMessage,
}: UseFavoritesControllerParams) {
  const [favorites, setFavorites] = useState<StoredFavorite[]>([]);
  const [favoritesReady, setFavoritesReady] = useState(false);
  // False when the stored favorites could not all be read: there may be
  // favorites, and fonts they keep, that `favorites` does not list.
  const [favoritesComplete, setFavoritesComplete] = useState(false);
  const favoriteInsertCountsRef = useRef<Record<string, number>>({});
  // The favorites as stored: what the next change starts from. Changes run one
  // at a time, after the favorites have been read (`queueRef`), and each is
  // shown only once it is stored, so none starts from a list that is not.
  // Null while they have not been read, and for good when they could not be:
  // a change then would store an order over the one that was never read.
  const storedRef = useRef<StoredFavorite[] | null>(null);
  // Why the favorites could not be read: said again when a change is refused.
  const loadErrorRef = useRef<string | null>(null);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  // The listing of what was set aside, asked for by the read that set it aside.
  const listedRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    queueRef.current = defaultFavoriteLibraryService.load().then(
      async ({ favorites: storedFavorites, skipped, unreadable }) => {
        if (skipped > 0) {
          // Set aside as they were read: list them for the banner, even when
          // this read is cancelled (StrictMode's first mount), as the read
          // that is kept finds nothing left to set aside. They are listed
          // before the favorites count as read, which lets the prune of
          // imported fonts run.
          listedRef.current = refreshSetAside();
        }
        await listedRef.current;
        if (cancelled) {
          return;
        }
        storedRef.current = storedFavorites;
        setFavorites(storedFavorites);
        setFavoritesComplete(skipped === 0 && unreadable.length === 0);
        setFavoritesReady(true);
        // Never deleted: set aside, and kept until the user discards it.
        for (const payload of unreadable) {
          defaultFavoriteLibraryService.setAside(payload).then(refreshSetAside, (error: unknown) => {
            // Kept where it was, and still not copied over.
            console.warn('The favorites that could not be read could not be set aside.', error);
            setErrorMessage(
              `Favorites that could not be read could not be set aside: ${getErrorMessage(error, 'Unknown error.')}`,
            );
          });
        }
      },
      (error: unknown) => {
        if (cancelled) {
          return;
        }
        loadErrorRef.current = `Failed to load favorites library: ${getErrorMessage(error, 'Unknown error.')}`;
        setErrorMessage(loadErrorRef.current);
        setFavoritesReady(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [setErrorMessage]);

  /**
   * Runs `change`, once the changes before it are done, on the favorites as
   * stored: it returns the favorites it makes and what to store for them.
   * They are shown once stored. Resolves with false when they could not be
   * stored, after saying so with `failure`, and refuses every change after
   * the favorites failed to load, saying that again.
   */
  function changeFavorites(
    change: (stored: StoredFavorite[]) => { next: StoredFavorite[]; stored: FavoritesChange } | null,
    failure: string,
  ): Promise<boolean> {
    const run = queueRef.current.then(async () => {
      const stored = storedRef.current;
      if (stored === null) {
        setErrorMessage(loadErrorRef.current);
        return false;
      }
      let planned: ReturnType<typeof change>;
      try {
        planned = change(stored);
        if (!planned) {
          return false;
        }
        await defaultFavoriteLibraryService.save(planned.stored);
      } catch (error) {
        setErrorMessage(`${failure}: ${getErrorMessage(error, 'Unknown error.')}`);
        return false;
      }
      storedRef.current = planned.next;
      setFavorites(planned.next);
      setErrorMessage(null);
      return true;
    });
    queueRef.current = run;
    return run;
  }

  /** Stores the selection as a new favorite. Resolves with whether it was stored. */
  function saveSelectionAsFavorite(): Promise<boolean> {
    const payload = buildFavoriteSelectionPayload(document, selectedNodeIds);
    if (payload.nodes.length === 0) {
      return Promise.resolve(false);
    }

    return changeFavorites((stored) => {
      const now = new Date().toISOString();
      const { previewColors } = summarizeFavoriteNodes(payload.nodes);
      const nextFavorite: StoredFavorite = {
        id: crypto.randomUUID(),
        name: uniquifyFavoriteName(buildDefaultFavoriteName(payload.nodes), stored),
        color: previewColors[0] || '#334155',
        nodes: payload.nodes,
        fonts: payload.fonts,
        createdAt: now,
        updatedAt: now,
      };
      const next = [...stored, nextFavorite];
      return { next, stored: { put: [nextFavorite], order: next.map((favorite) => favorite.id) } };
    }, 'Failed to save favorite');
  }

  /** Changes the favorite `favoriteId` with `update`, storing only that favorite. */
  function updateFavorite(
    favoriteId: string,
    update: (favorite: StoredFavorite) => StoredFavorite,
    failure: string,
  ): Promise<boolean> {
    return changeFavorites((stored) => {
      const favorite = stored.find((entry) => entry.id === favoriteId);
      if (!favorite) {
        return null;
      }
      const updated = update(favorite);
      return {
        next: stored.map((entry) => (entry === favorite ? updated : entry)),
        stored: { put: [updated] },
      };
    }, failure);
  }

  async function insertFavorite(favoriteId: string) {
    const favorite = favorites.find((entry) => entry.id === favoriteId);
    if (!favorite) {
      return;
    }

    // A font that cannot be restored is missing, as in a file opened without
    // it: the favorite is inserted all the same.
    let restoredFamilies = new Set<string>();
    let fontsRestored = true;
    try {
      restoredFamilies = await restoreUploadedFontsForReferences({
        references: favorite.fonts,
        availableFonts,
        registerAvailableFont,
      });
    } catch (error) {
      fontsRestored = false;
      console.warn('The imported fonts of a favorite could not be restored.', error);
    }

    const nextInsertCount = (favoriteInsertCountsRef.current[favoriteId] ?? 0) + 1;
    favoriteInsertCountsRef.current[favoriteId] = nextInsertCount;
    const insertedNodes = instantiateFavoriteNodes(favorite.nodes, nextInsertCount);

    const availableFamilies = new Set(availableFonts.map((f) => f.family));
    applyTransaction([
      {
        family: 'document' as const,
        command: { type: 'insert_nodes' as const, nodes: insertedNodes },
      },
      ...favorite.fonts
        .filter((font) => availableFamilies.has(font.family) || restoredFamilies.has(font.family))
        .map((font) => ({
          family: 'document' as const,
          command: { type: 'register_font' as const, font },
        })),
      {
        family: 'selection' as const,
        command: {
          type: 'select_nodes' as const,
          nodeIds: insertedNodes.map((node) => node.id),
        },
      },
    ]);
    setErrorMessage(
      fontsRestored ? null : 'The imported fonts of this favorite could not be loaded.',
    );
  }

  function deleteFavorite(favoriteId: string): Promise<boolean> {
    return changeFavorites((stored) => {
      const next = stored.filter((favorite) => favorite.id !== favoriteId);
      if (next.length === stored.length) {
        return null;
      }
      return {
        next,
        stored: { remove: [favoriteId], order: next.map((favorite) => favorite.id) },
      };
    }, 'Failed to delete favorite').then((deleted) => {
      if (deleted) {
        delete favoriteInsertCountsRef.current[favoriteId];
      }
      return deleted;
    });
  }

  function renameFavorite(favoriteId: string, name: string): Promise<boolean> {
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
  function reorderFavorite(favoriteId: string, beforeId: string | null): Promise<boolean> {
    if (favoriteId === beforeId) {
      return Promise.resolve(false);
    }
    return changeFavorites((stored) => {
      const moved = stored.find((favorite) => favorite.id === favoriteId);
      if (!moved) {
        return null;
      }
      const next = stored.filter((favorite) => favorite !== moved);
      const beforeIndex = next.findIndex((favorite) => favorite.id === beforeId);
      next.splice(beforeIndex === -1 ? next.length : beforeIndex, 0, moved);
      if (next.every((favorite, index) => favorite === stored[index])) {
        return null;
      }
      return { next, stored: { order: next.map((favorite) => favorite.id) } };
    }, 'Failed to reorder favorites');
  }

  function recolorFavorite(favoriteId: string, color: string): Promise<boolean> {
    return updateFavorite(
      favoriteId,
      (favorite) => ({ ...favorite, color, updatedAt: new Date().toISOString() }),
      'Failed to update favorite color',
    );
  }

  return {
    favorites,
    favoritesComplete,
    favoritesReady,
    deleteFavorite,
    insertFavorite,
    recolorFavorite,
    renameFavorite,
    reorderFavorite,
    saveSelectionAsFavorite,
  };
}
