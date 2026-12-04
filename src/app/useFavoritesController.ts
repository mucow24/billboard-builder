import { useEffect, useRef, useState } from 'react';

import { refreshSetAside } from './appStatus';
import {
  buildDefaultFavoriteName,
  instantiateFavoriteNodes,
  uniquifyFavoriteName,
} from './favoriteLibrary';
import { restoreUploadedFontsForReferences } from './uploadedFontPersistence';
import { buildFavoriteSelectionPayload, summarizeFavoriteNodes } from '../editor/document/favoriteLibrary';
import { defaultFavoriteLibraryService, type StoredFavorite } from '../editor/persistence/favoriteLibraryService';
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
  // False when the stored favorites could not be read: there may be favorites,
  // and fonts they keep, that `favorites` does not list.
  const [favoritesComplete, setFavoritesComplete] = useState(false);
  const favoriteInsertCountsRef = useRef<Record<string, number>>({});

  useEffect(() => {
    try {
      const { favorites: storedFavorites, unreadable } = defaultFavoriteLibraryService.load();
      setFavorites(storedFavorites);
      setFavoritesComplete(unreadable === null);
      // Never deleted: set aside, and kept until the user discards it.
      if (unreadable) {
        defaultFavoriteLibraryService.setAside(unreadable).then(refreshSetAside, (error: unknown) => {
          console.warn('The favorites that could not be read could not be set aside.', error);
        });
      }
    } catch (error) {
      setErrorMessage(
        `Failed to load favorites library: ${getErrorMessage(error, 'Unknown error.')}`,
      );
    } finally {
      setFavoritesReady(true);
    }
  }, [setErrorMessage]);

  function persistFavorites(nextFavorites: StoredFavorite[]) {
    defaultFavoriteLibraryService.save(nextFavorites);
    setFavorites(nextFavorites);
  }

  function saveSelectionAsFavorite(): boolean {
    const payload = buildFavoriteSelectionPayload(document, selectedNodeIds);
    if (payload.nodes.length === 0) {
      return false;
    }

    const now = new Date().toISOString();
    const name = uniquifyFavoriteName(
      buildDefaultFavoriteName(payload.nodes),
      favorites,
    );
    const { previewColors } = summarizeFavoriteNodes(payload.nodes);
    const nextFavorite: StoredFavorite = {
      id: crypto.randomUUID(),
      name,
      color: previewColors[0] || '#334155',
      nodes: payload.nodes,
      fonts: payload.fonts,
      createdAt: now,
      updatedAt: now,
    };

    try {
      persistFavorites([...favorites, nextFavorite]);
      setErrorMessage(null);
      return true;
    } catch (error) {
      setErrorMessage(
        `Failed to save favorite: ${getErrorMessage(error, 'Unknown error.')}`,
      );
      return false;
    }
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

  function deleteFavorite(favoriteId: string) {
    const nextFavorites = favorites.filter((favorite) => favorite.id !== favoriteId);
    if (nextFavorites.length === favorites.length) {
      return;
    }

    try {
      persistFavorites(nextFavorites);
      delete favoriteInsertCountsRef.current[favoriteId];
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(
        `Failed to delete favorite: ${getErrorMessage(error, 'Unknown error.')}`,
      );
    }
  }

  function renameFavorite(favoriteId: string, name: string) {
    const nextFavorites = favorites.map((fav) =>
      fav.id === favoriteId
        ? { ...fav, name, updatedAt: new Date().toISOString() }
        : fav,
    );

    try {
      persistFavorites(nextFavorites);
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(
        `Failed to rename favorite: ${getErrorMessage(error, 'Unknown error.')}`,
      );
    }
  }

  function reorderFavorite(fromIndex: number, toIndex: number) {
    if (fromIndex === toIndex) {
      return;
    }
    try {
      const reordered = favorites.slice();
      const [item] = reordered.splice(fromIndex, 1);
      reordered.splice(toIndex, 0, item);
      persistFavorites(reordered);
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(
        `Failed to reorder favorites: ${getErrorMessage(error, 'Unknown error.')}`,
      );
    }
  }

  function recolorFavorite(favoriteId: string, color: string) {
    const nextFavorites = favorites.map((fav) =>
      fav.id === favoriteId
        ? { ...fav, color, updatedAt: new Date().toISOString() }
        : fav,
    );

    try {
      persistFavorites(nextFavorites);
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(
        `Failed to update favorite color: ${getErrorMessage(error, 'Unknown error.')}`,
      );
    }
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
