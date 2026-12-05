/* eslint-disable react-refresh/only-export-components -- hook + provider are co-located by design */
import { createContext, useContext, useMemo, type ReactNode } from 'react';

import { reportFailure } from '../actions/appStatus';

/** What the font menu shows besides the list of fonts it is given. */
export interface FontMenuData {
  /** The fonts the text of the canvas is set in, for the "In this canvas" section. */
  canvasFamilies: readonly string[];
  /** The names of the menu rows marked as favorites; null until they are read: no stars then. */
  favoriteNames: readonly string[] | null;
  /** Marks the row called `name` as a favorite, or unmarks it. */
  toggleFavorite: (name: string) => void;
}

const FontMenuContext = createContext<FontMenuData | null>(null);

/** Null outside the editor: the menu is then the plain list of fonts, without stars. */
export function useFontMenuData() {
  return useContext(FontMenuContext);
}

interface FontMenuProviderProps extends Omit<FontMenuData, 'toggleFavorite'> {
  children: ReactNode;
  /** Marks the row called `name` as a favorite, or unmarks it; settles once the change is stored (or its failure said) and read back. */
  toggleFavorite: (name: string) => Promise<void>;
}

export function FontMenuProvider({
  canvasFamilies,
  children,
  favoriteNames,
  toggleFavorite,
}: FontMenuProviderProps) {
  const data = useMemo(
    () => ({
      canvasFamilies,
      favoriteNames,
      // The menu does not wait for the star to be stored. A failed store is said on the app's
      // error surface by the store itself, and the promise never rejects; this catch only keeps
      // a rejection, should one ever come, from going unhandled.
      toggleFavorite: (name: string) => {
        toggleFavorite(name).catch(reportFailure('Failed to save the favorite fonts'));
      },
    }),
    [canvasFamilies, favoriteNames, toggleFavorite],
  );
  return <FontMenuContext.Provider value={data}>{children}</FontMenuContext.Provider>;
}
