import { z } from 'zod';

import type { DocumentFontReference } from '../document/documentTypes';
import { CANVAS_STORE_NAME, runTransaction } from './indexedDbEditorDatabase';
import { describeUnreadable, moveAside, moveRecordAside } from './setAsideStore';

/**
 * Where older builds kept the favorite fonts, as one payload in localStorage.
 * It is copied into IndexedDB once, at startup, and removed only once the copy
 * has committed.
 */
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

// Each favorite font is a record of its own in the `canvas` object store,
// beside the working copy and the library, for the reason given in
// documentLibraryStore.ts, keyed by the name of its row. Starring or unstarring
// writes that one record, and a record that cannot be read is set aside when
// it is read, never written over.
const FONT_KEY_PREFIX = 'favorite-font:';

const favoriteFontSchema = z.object({
  name: z.string().min(1),
  files: z.array(
    z.object({
      family: z.string(),
      sourceName: z.string(),
      kind: z.enum(['system', 'bundled', 'uploaded']),
    }),
  ),
});

const favoriteFontRecordSchema = favoriteFontSchema.extend({ version: z.literal(1) });

const legacyPayloadSchema = z.object({
  version: z.literal(1),
  fonts: z.array(z.unknown()),
});

/**
 * The favorite fonts an older build kept in localStorage, when they could not
 * all be read. Those that could have been copied into IndexedDB; the payload
 * stays where it was until it is set aside.
 */
export interface UnreadableFavoriteFonts {
  raw: string;
  reason: string;
}

export interface FavoriteFontsRead {
  /** The stored favorite fonts that could be read, by name. */
  fonts: FavoriteFont[];
  /**
   * False when some could not be read: there may be favorites, and imported
   * files they keep, that `fonts` does not list. A stored one that could not
   * be read has been set aside: list what is set aside again to show it.
   */
  complete: boolean;
  /**
   * How many stored favorite fonts could not be read. Each has been set aside
   * in the transaction that read it: list what is set aside again to show them.
   */
  skipped: number;
  /** An older build's payload that could not all be read, if any: pass it to `setAsideFavoriteFonts`. */
  unreadable: UnreadableFavoriteFonts | null;
}

function fontKey(name: string): string {
  return `${FONT_KEY_PREFIX}${name}`;
}

/** Every favorite font's key: U+FFFF sorts after any character a name holds. */
function fontKeys(): IDBKeyRange {
  return IDBKeyRange.bound(FONT_KEY_PREFIX, `${FONT_KEY_PREFIX}${String.fromCharCode(0xffff)}`);
}

function toRecord(font: FavoriteFont) {
  return { version: 1, name: font.name, files: font.files };
}

function isReadableRecord(value: unknown): boolean {
  return favoriteFontRecordSchema.safeParse(value).success;
}

/**
 * The fonts of an older build's payload, each read on its own: one that
 * cannot be read does not cost the others. `failure` says why the payload, or
 * the first font in it, could not be read; null when all could.
 */
function parseLegacyPayload(raw: string): { fonts: FavoriteFont[]; failure: string | null } {
  let entries: unknown[];
  try {
    entries = legacyPayloadSchema.parse(JSON.parse(raw)).fonts;
  } catch (error) {
    return { fonts: [], failure: describeUnreadable(error) };
  }
  const fonts: FavoriteFont[] = [];
  let failure: string | null = null;
  for (const [index, entry] of entries.entries()) {
    const parsed = favoriteFontSchema.safeParse(entry);
    if (parsed.success) {
      fonts.push({ name: parsed.data.name, files: parsed.data.files });
    } else {
      failure ??= describeUnreadable(
        `Favorite font ${index + 1} of ${entries.length} could not be read: ${parsed.error.message}`,
      );
    }
  }
  return { fonts, failure };
}

/**
 * Stores `fonts`, each where no favorite of its name is stored yet: one
 * already stored, readable or not, is left as it is.
 */
function copyIntoRecords(fonts: readonly FavoriteFont[]): Promise<void> {
  return runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
    const keysRequest = store.getAllKeys(fontKeys());
    keysRequest.onsuccess = () => {
      const storedKeys = new Set(keysRequest.result.map(String));
      for (const font of fonts) {
        if (!storedKeys.has(fontKey(font.name))) {
          store.put(toRecord(font), fontKey(font.name));
        }
      }
    };
  });
}

/**
 * Copies an older build's payload into IndexedDB. The payload is removed once
 * the copy has committed, and only if it is still the one copied. A payload
 * that could not all be read is returned instead, kept where it is: it is
 * removed only by being set aside.
 */
async function copyLegacyPayload(): Promise<UnreadableFavoriteFonts | null> {
  const raw = window.localStorage.getItem(FAVORITE_FONTS_STORAGE_KEY);
  if (!raw) {
    return null;
  }
  const { fonts, failure } = parseLegacyPayload(raw);
  if (fonts.length > 0) {
    await copyIntoRecords(fonts);
  }
  if (failure !== null) {
    return { raw, reason: failure };
  }
  if (window.localStorage.getItem(FAVORITE_FONTS_STORAGE_KEY) === raw) {
    window.localStorage.removeItem(FAVORITE_FONTS_STORAGE_KEY);
  }
  return null;
}

/**
 * Reads the stored favorite fonts, by name. Each that cannot be read is set
 * aside in the same transaction (`moveRecordAside`), exactly as it was
 * stored, and counted in `skipped`: list what is set aside again to show it.
 * If one cannot be set aside, none is. Rejects when storage fails.
 */
export function readFavoriteFonts(): Promise<{ fonts: FavoriteFont[]; skipped: number }> {
  return runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
    const fonts: FavoriteFont[] = [];
    let skipped = 0;
    const keysRequest = store.getAllKeys(fontKeys());
    const valuesRequest = store.getAll(fontKeys());
    // Requests complete in order: the keys have been read by now.
    valuesRequest.onsuccess = () => {
      for (const [index, value] of valuesRequest.result.entries()) {
        const parsed = favoriteFontRecordSchema.safeParse(value);
        if (parsed.success) {
          fonts.push({ name: parsed.data.name, files: parsed.data.files });
        } else {
          const key = String(keysRequest.result[index]);
          const name = key.slice(FONT_KEY_PREFIX.length);
          moveRecordAside(store, key, 'favorite-font-record', value, parsed.error, name);
          skipped += 1;
        }
      }
    };
    return () => ({ fonts, skipped });
  });
}

/**
 * Reads the stored favorite fonts, first copying in those an older build kept
 * in localStorage. Rejects when storage fails, the copy included: an older
 * build's payload then stays where it is.
 */
export async function loadFavoriteFonts(): Promise<FavoriteFontsRead> {
  const unreadable = await copyLegacyPayload();
  const { fonts, skipped } = await readFavoriteFonts();
  return { fonts, complete: skipped === 0 && unreadable === null, skipped, unreadable };
}

/**
 * Stores `font`, in place of the favorite of its name, if any. Rejects,
 * storing nothing, when that favorite is stored but cannot be read.
 */
export async function saveFavoriteFont(font: FavoriteFont): Promise<void> {
  const refused = await runTransaction<boolean>(CANVAS_STORE_NAME, 'readwrite', (store) => {
    let unreadable = false;
    const stored = store.get(fontKey(font.name));
    stored.onsuccess = () => {
      if (stored.result !== undefined && !isReadableRecord(stored.result)) {
        unreadable = true;
        return;
      }
      store.put(toRecord(font), fontKey(font.name));
    };
    return () => unreadable;
  });
  if (refused) {
    throw new Error(
      `The stored favorite font "${font.name}" could not be read. It is kept, and nothing is saved over it.`,
    );
  }
}

/** Deletes the favorite font `name`. */
export async function removeFavoriteFont(name: string): Promise<void> {
  await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
    store.delete(fontKey(name));
  });
}

/**
 * Moves an older build's payload that could not all be read into a set-aside
 * record (`setAsideStore`), removing it from localStorage only once the record
 * is stored.
 */
export function setAsideFavoriteFonts(unreadable: UnreadableFavoriteFonts): Promise<void> {
  return moveAside(
    { source: 'favorite-fonts', raw: unreadable.raw, documentId: null, reason: unreadable.reason },
    () => window.localStorage.getItem(FAVORITE_FONTS_STORAGE_KEY),
    () => window.localStorage.removeItem(FAVORITE_FONTS_STORAGE_KEY),
  );
}
