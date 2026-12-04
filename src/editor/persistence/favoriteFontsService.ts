import { z } from 'zod';

import type { DocumentFontReference } from '../document/documentTypes';
import { describeUnreadable, moveAside } from './setAsideStore';

export const FAVORITE_FONTS_STORAGE_KEY = 'billboard-builder:favorite-fonts:v1';

/**
 * A row of the font menu marked as a favorite: a font, or a family with all of
 * its weights.
 */
export interface FavoriteFont {
  /** The row's name in the menu: "Barlow", "Cal Sans". */
  name: string;
  /**
   * The imported font files behind the row when it was marked. They are kept
   * in storage for as long as the favorite is, like the files a canvas uses.
   * Empty for system and bundled fonts, which are always there.
   */
  files: DocumentFontReference[];
}

const favoriteFontsSchema = z.object({
  version: z.literal(1),
  fonts: z.array(
    z.object({
      name: z.string().min(1),
      files: z.array(
        z.object({
          family: z.string(),
          sourceName: z.string(),
          kind: z.enum(['system', 'bundled', 'uploaded']),
        }),
      ),
    }),
  ),
});

/** A stored payload of favorite fonts that could not be read. It stays stored until it is set aside. */
export interface UnreadableFavoriteFonts {
  raw: string;
  reason: string;
}

export interface FavoriteFontsRead {
  /** The stored favorite fonts: none when they could not be read. */
  fonts: FavoriteFont[];
  /**
   * False when storage refused to be read or the payload could not be: there
   * may be favorites, and imported files they keep, that `fonts` does not list.
   */
  complete: boolean;
  /** The payload that could not be read, if any: pass it to `setAsideFavoriteFonts`. */
  unreadable: UnreadableFavoriteFonts | null;
}

function parseFavoriteFonts(raw: string): FavoriteFont[] {
  return favoriteFontsSchema.parse(JSON.parse(raw)).fonts;
}

/** Reads the stored favorite fonts. A payload that cannot be read is left where it is. */
export function readFavoriteFonts(): FavoriteFontsRead {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(FAVORITE_FONTS_STORAGE_KEY);
  } catch {
    return { fonts: [], complete: false, unreadable: null };
  }
  if (!raw) {
    return { fonts: [], complete: true, unreadable: null };
  }
  try {
    return { fonts: parseFavoriteFonts(raw), complete: true, unreadable: null };
  } catch (error) {
    return { fonts: [], complete: false, unreadable: { raw, reason: describeUnreadable(error) } };
  }
}

/** The stored favorite fonts; none when they cannot be read (`readFavoriteFonts` says why). */
export function loadFavoriteFonts(): FavoriteFont[] {
  return readFavoriteFonts().fonts;
}

/**
 * Moves an unreadable payload into a set-aside record (`setAsideStore`),
 * removing it from localStorage only once the record is stored. Until then
 * `saveFavoriteFonts` refuses to write over it.
 */
export function setAsideFavoriteFonts(unreadable: UnreadableFavoriteFonts): Promise<void> {
  return moveAside(
    { source: 'favorite-fonts', raw: unreadable.raw, documentId: null, reason: unreadable.reason },
    () => window.localStorage.getItem(FAVORITE_FONTS_STORAGE_KEY),
    () => window.localStorage.removeItem(FAVORITE_FONTS_STORAGE_KEY),
  );
}

/** Stores `fonts`. Throws, storing nothing, while the stored payload cannot be read. */
export function saveFavoriteFonts(fonts: readonly FavoriteFont[]): void {
  if (readFavoriteFonts().unreadable) {
    throw new Error(
      'The stored favorite fonts could not be read. They are kept, and nothing is saved over them.',
    );
  }
  window.localStorage.setItem(
    FAVORITE_FONTS_STORAGE_KEY,
    JSON.stringify({ version: 1, fonts }),
  );
}
