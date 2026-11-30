import { useCallback, useState } from 'react';
import { z } from 'zod';

import {
  defaultLibrarySortDirection,
  type LibrarySortDirection,
  type LibrarySortField,
} from './librarySort';

export const LIBRARY_SORT_STORAGE_KEY = 'billboard-builder:library-sort:v1';

export interface LibrarySortPreference {
  field: LibrarySortField;
  direction: LibrarySortDirection;
}

/** Last opened first. */
const DEFAULT_PREFERENCE: LibrarySortPreference = { field: 'opened', direction: 'desc' };

const preferenceSchema = z.object({
  version: z.literal(1),
  field: z.enum(['opened', 'saved', 'created', 'name']),
  direction: z.enum(['asc', 'desc']),
});

/** The stored preference; the default when there is none, or it cannot be read. */
export function loadLibrarySortPreference(): LibrarySortPreference {
  try {
    const raw = window.localStorage.getItem(LIBRARY_SORT_STORAGE_KEY);
    if (raw) {
      const { field, direction } = preferenceSchema.parse(JSON.parse(raw));
      return { field, direction };
    }
  } catch {
    // Unreadable, or storage is blocked: the default will do.
  }
  return { ...DEFAULT_PREFERENCE };
}

/** Stores the preference; blocked or full storage just means it is not remembered. */
export function saveLibrarySortPreference(preference: LibrarySortPreference): void {
  try {
    window.localStorage.setItem(
      LIBRARY_SORT_STORAGE_KEY,
      JSON.stringify({ version: 1, ...preference }),
    );
  } catch {
    // Storage is blocked or full.
  }
}

/**
 * How the library is sorted, remembered across visits. Picking another field
 * starts it in its usual order (names A to Z, dates newest first); `reverse`
 * flips the order of the field in use.
 */
export function useLibrarySortPreference() {
  const [preference, setPreference] = useState(loadLibrarySortPreference);

  const update = useCallback((next: LibrarySortPreference) => {
    setPreference(next);
    saveLibrarySortPreference(next);
  }, []);

  const setField = useCallback(
    (field: LibrarySortField) => update({ field, direction: defaultLibrarySortDirection(field) }),
    [update],
  );

  const reverse = useCallback(
    () =>
      update({
        field: preference.field,
        direction: preference.direction === 'asc' ? 'desc' : 'asc',
      }),
    [preference, update],
  );

  return { ...preference, setField, reverse };
}
