import { useEffect } from 'react';

import {
  deleteFavorite,
  favoriteFontFilesOf,
  favoriteFontNamesOf,
  insertFavorite,
  recolorFavorite,
  renameFavorite,
  reorderFavorite,
  saveSelectionAsFavorite,
  startFavorites,
  toggleFavoriteFont,
  useFavorites,
} from '../editor/actions/favorites';

/** The favorites read, as the editor reads them when it appears, and their store. */
export function useFavoritesUnderTest() {
  useEffect(() => startFavorites(), []);
  const state = useFavorites();
  return {
    ...state,
    favoriteFontNames: favoriteFontNamesOf(state.favoriteFonts),
    favoriteFontFiles: favoriteFontFilesOf(state.favoriteFonts),
    deleteFavorite,
    insertFavorite,
    recolorFavorite,
    renameFavorite,
    reorderFavorite,
    saveSelectionAsFavorite,
    toggleFavoriteFont,
  };
}
