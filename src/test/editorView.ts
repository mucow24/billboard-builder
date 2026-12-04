import { useEffect } from 'react';

import { useEditorServices } from '../app/useEditorServices';
import { discardSetAsideRecord, selectAutosaveHeldBy, useAppStatus } from '../editor/actions/appStatus';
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
import { followFontList } from '../editor/actions/fontActions';
import { useEditorStore } from '../editor/state/store';

/*
 * What the tests of the editor's services and of the favorites read: the
 * stores the components read, and the functions they call, gathered in the
 * shape the deleted `useEditorController` returned, so its cases kept their
 * assertions when B6 deleted it.
 */

/** The services running, as the editor runs them, and the stores they keep, read on each render. */
export function useEditorUnderTest(args: Parameters<typeof useEditorServices>[0]) {
  // Startup (`useEditorStartup`) follows the font list in the app.
  useEffect(() => followFontList(), []);
  useEditorServices(args);
  const editor = useEditorStore((state) => state.editor);
  const errorMessage = useAppStatus((status) => status.errorMessage);
  const setAsideRecords = useAppStatus((status) => status.setAside);
  const autosaveHeldBy = useAppStatus(selectAutosaveHeldBy);
  const favorites = useFavorites((state) => state.favorites);
  const favoriteFonts = useFavorites((state) => state.favoriteFonts);
  return {
    actions: {
      deleteFavorite,
      discardSetAside: discardSetAsideRecord,
      dispatch: useEditorStore.getState().dispatch,
      insertFavorite,
      recolorFavorite,
      renameFavorite,
      reorderFavorite,
      saveSelectionAsFavorite,
    },
    state: {
      autosaveHeldBy,
      availableFonts: editor.session.availableFonts,
      canUndo: editor.history.past.length > 0,
      document: editor.document,
      errorMessage,
      favoriteFontNames: favoriteFontNamesOf(favoriteFonts),
      favorites,
      selectedNodeIds: editor.session.selectedNodeIds,
      setAsideRecords: setAsideRecords ?? [],
    },
  };
}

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
