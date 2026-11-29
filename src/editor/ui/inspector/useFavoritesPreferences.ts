import { useCallback, useRef, useState } from 'react';
import { z } from 'zod';

import type { FavoritesSortDirection, FavoritesSortField } from './favoritesSort';

export const FAVORITES_PREFERENCES_STORAGE_KEY = 'billboard-builder:favorites-prefs:v1';

export interface FavoritesPreferences {
  sortField: FavoritesSortField;
  sortDirection: FavoritesSortDirection;
}

const DEFAULTS: FavoritesPreferences = {
  sortField: 'manual',
  sortDirection: 'asc',
};

const preferencesSchema = z.object({
  version: z.literal(1),
  sortField: z.enum(['manual', 'name', 'parts', 'color']),
  sortDirection: z.enum(['asc', 'desc']),
});

export function loadFavoritesPreferences(): FavoritesPreferences {
  try {
    const raw = window.localStorage.getItem(FAVORITES_PREFERENCES_STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = preferencesSchema.parse(JSON.parse(raw));
    return { sortField: parsed.sortField, sortDirection: parsed.sortDirection };
  } catch {
    // Unreadable or invalid preferences (or storage that refuses access):
    // fall back to the defaults, and drop the bad entry if storage allows it.
    try {
      window.localStorage.removeItem(FAVORITES_PREFERENCES_STORAGE_KEY);
    } catch {
      // Storage is blocked; nothing to clean up.
    }
    return { ...DEFAULTS };
  }
}

/** Saves the preferences; blocked or full storage just means they are not remembered. */
export function saveFavoritesPreferences(prefs: FavoritesPreferences): void {
  try {
    window.localStorage.setItem(
      FAVORITES_PREFERENCES_STORAGE_KEY,
      JSON.stringify({ version: 1, ...prefs }),
    );
  } catch {
    // Storage is blocked or full.
  }
}

export interface UseFavoritesPreferencesResult extends FavoritesPreferences {
  setSortField: (field: FavoritesSortField) => void;
  setSortDirection: (direction: FavoritesSortDirection) => void;
}

export function useFavoritesPreferences(): UseFavoritesPreferencesResult {
  const [prefs, setPrefs] = useState<FavoritesPreferences>(() => loadFavoritesPreferences());
  // The latest preferences, so a setter can save outside the state updater
  // (an updater must be pure, and may run more than once).
  const prefsRef = useRef(prefs);

  const update = useCallback((change: Partial<FavoritesPreferences>) => {
    const next = { ...prefsRef.current, ...change };
    prefsRef.current = next;
    setPrefs(next);
    saveFavoritesPreferences(next);
  }, []);

  const setSortField = useCallback(
    (sortField: FavoritesSortField) => update({ sortField }),
    [update],
  );

  const setSortDirection = useCallback(
    (sortDirection: FavoritesSortDirection) => update({ sortDirection }),
    [update],
  );

  return {
    sortField: prefs.sortField,
    sortDirection: prefs.sortDirection,
    setSortField,
    setSortDirection,
  };
}
