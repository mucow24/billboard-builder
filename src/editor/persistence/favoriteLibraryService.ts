import { z } from 'zod';

import { parseCanvasNodes } from '../document/documentSchema';
import type { CanvasNode, DocumentFontReference } from '../document/documentTypes';
import { CANVAS_STORE_NAME, runTransaction } from './indexedDbEditorDatabase';
import { describeUnreadable, moveAside, moveRecordAside } from './setAsideStore';

export interface StoredFavorite {
  color?: string;
  createdAt: string;
  fonts: DocumentFontReference[];
  id: string;
  name: string;
  nodes: CanvasNode[];
  updatedAt: string;
}

/**
 * A favorites payload that an older build kept in localStorage, and that
 * could not all be read. Whatever in it could be read has been copied into
 * IndexedDB; the payload stays where it was until it is set aside. A
 * templates payload beside a favorites one is not copied at all: older builds
 * did not read it either.
 */
export interface UnreadableFavorites {
  source: 'favorites' | 'legacy-favorites';
  raw: string;
  reason: string;
}

export interface FavoriteLibraryRead {
  /** The stored favorites that could be read, in their order. */
  favorites: StoredFavorite[];
  /**
   * How many stored records of the favorites (a favorite, or their order)
   * could not be read. Each has been set aside (`setAsideStore`), exactly as
   * it was stored, in the transaction that read it: list what is set aside
   * again to show them.
   */
  skipped: number;
  /** The payloads of older builds that could not all be read: pass each to `setAside`. */
  unreadable: UnreadableFavorites[];
}

/** What a change to the favorites stores, in one transaction. */
export interface FavoritesChange {
  /** Favorites to store: new ones, and changed ones, each in its own record. */
  put?: readonly StoredFavorite[];
  /** The ids of favorites to delete. */
  remove?: readonly string[];
  /** The order of the favorites, by id. Left as stored when not given. */
  order?: readonly string[];
}

// Each favorite is a record of its own in the `canvas` object store, beside
// the working copy and the library, for the reason given in
// documentLibraryStore.ts. A change writes only the favorites it changes, and
// a favorite that cannot be read is set aside when it is read, never written
// over. The order
// is a small record of its own, so reordering writes no favorite.
const FAVORITE_KEY_PREFIX = 'favorite:';
const ORDER_KEY = 'favorite-order';

/**
 * Where older builds kept the favorites, as one payload in localStorage. Each
 * is copied into IndexedDB once, at startup, and removed only once the copy
 * has committed.
 */
const LEGACY_STORAGE_KEYS: Record<UnreadableFavorites['source'], string> = {
  favorites: 'billboard-builder:favorites:v1',
  // Favorites were called templates before that.
  'legacy-favorites': 'billboard-builder:templates:v1',
};

const LEGACY_PAYLOADS = [
  { source: 'favorites', storageKey: LEGACY_STORAGE_KEYS.favorites, listField: 'favorites' },
  {
    source: 'legacy-favorites',
    storageKey: LEGACY_STORAGE_KEYS['legacy-favorites'],
    listField: 'templates',
  },
] as const;

type LegacyPayload = (typeof LEGACY_PAYLOADS)[number];

const fontReferenceSchema = z.object({
  family: z.string(),
  sourceName: z.string(),
  kind: z.enum(['system', 'bundled', 'uploaded']),
});

const storedFavoriteSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  color: z.string().optional(),
  nodes: z.unknown(),
  fonts: z.array(fontReferenceSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const favoriteRecordSchema = storedFavoriteSchema.extend({ version: z.literal(1) });

const orderRecordSchema = z.object({
  version: z.literal(1),
  ids: z.array(z.string()),
});

const legacyPayloadSchemas = {
  favorites: z.object({ version: z.literal(1), favorites: z.array(z.unknown()) }),
  templates: z.object({ version: z.literal(1), templates: z.array(z.unknown()) }),
};

function favoriteKey(id: string): string {
  return `${FAVORITE_KEY_PREFIX}${id}`;
}

/** Every favorite's key: U+FFFF sorts after any character an id holds. */
function favoriteKeys(): IDBKeyRange {
  return IDBKeyRange.bound(FAVORITE_KEY_PREFIX, `${FAVORITE_KEY_PREFIX}${String.fromCharCode(0xffff)}`);
}

function toStoredFavorite(input: z.infer<typeof storedFavoriteSchema>): StoredFavorite {
  return {
    id: input.id,
    name: input.name,
    color: input.color,
    nodes: parseCanvasNodes(input.nodes),
    fonts: input.fonts,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  };
}

function toRecord(favorite: StoredFavorite) {
  return {
    version: 1,
    id: favorite.id,
    name: favorite.name,
    color: favorite.color,
    nodes: favorite.nodes,
    fonts: favorite.fonts,
    createdAt: favorite.createdAt,
    updatedAt: favorite.updatedAt,
  };
}

function toOrderRecord(ids: readonly string[]) {
  return { version: 1, ids: [...ids] };
}

/** The ids in `value`, a stored order record; null when it cannot be read. */
function parseOrder(value: unknown): string[] | null {
  const parsed = orderRecordSchema.safeParse(value);
  return parsed.success ? parsed.data.ids : null;
}

/**
 * The ids in `value`, the order record as read in `store`'s transaction, or
 * none. One that cannot be read is set aside in that transaction
 * (`moveRecordAside`), never written over: the favorites are then listed
 * oldest first, and `setAside` is true.
 */
function readOrder(store: IDBObjectStore, value: unknown): { ids: string[]; setAside: boolean } {
  if (value === undefined) {
    return { ids: [], setAside: false };
  }
  const parsed = orderRecordSchema.safeParse(value);
  if (parsed.success) {
    return { ids: parsed.data.ids, setAside: false };
  }
  moveRecordAside(store, ORDER_KEY, 'favorite-order-record', value, parsed.error);
  return { ids: [], setAside: true };
}

/**
 * `favorites` in the stored order. Favorites the order does not list (stored
 * by another tab since, say) follow, oldest first.
 */
function sortByOrder(favorites: StoredFavorite[], order: readonly string[]): StoredFavorite[] {
  const positions = new Map(order.map((id, index) => [id, index]));
  return favorites.slice().sort((a, b) => {
    const positionA = positions.get(a.id) ?? Infinity;
    const positionB = positions.get(b.id) ?? Infinity;
    if (positionA !== positionB) {
      return positionA - positionB;
    }
    return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
  });
}

/**
 * The favorites of an older build's payload, each read on its own: one that
 * cannot be read does not cost the others. `failure` says why the payload,
 * or the first favorite in it, could not be read; null when all could.
 */
function parseLegacyPayload(
  raw: string,
  legacy: LegacyPayload,
): { favorites: StoredFavorite[]; failure: string | null } {
  let entries: unknown[];
  try {
    const payload: unknown = JSON.parse(raw);
    entries =
      legacy.listField === 'favorites'
        ? legacyPayloadSchemas.favorites.parse(payload).favorites
        : legacyPayloadSchemas.templates.parse(payload).templates;
  } catch (error) {
    return { favorites: [], failure: describeUnreadable(error) };
  }

  const favorites: StoredFavorite[] = [];
  let failure: string | null = null;
  for (const [index, entry] of entries.entries()) {
    try {
      favorites.push(toStoredFavorite(storedFavoriteSchema.parse(entry)));
    } catch (error) {
      failure ??= describeUnreadable(
        `Favorite ${index + 1} of ${entries.length} could not be read: ${describeUnreadable(error)}`,
      );
    }
  }
  return { favorites, failure };
}

/**
 * Stores `favorites`, each where no favorite of its id is stored yet, and adds
 * them to the end of the order. A favorite already stored, readable or not,
 * is left as it is: a copy that ran before, and whose payload could not be
 * removed, is not run over what has been done since.
 */
function copyIntoRecords(favorites: readonly StoredFavorite[]): Promise<void> {
  return runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
    const keysRequest = store.getAllKeys(favoriteKeys());
    const orderRequest = store.get(ORDER_KEY);
    // Requests complete in order: the keys have been read by now.
    orderRequest.onsuccess = () => {
      const storedKeys = new Set(keysRequest.result.map(String));
      const copied = favorites.filter((favorite) => !storedKeys.has(favoriteKey(favorite.id)));
      if (copied.length === 0) {
        return;
      }
      for (const favorite of copied) {
        store.put(toRecord(favorite), favoriteKey(favorite.id));
      }
      const stored: unknown = orderRequest.result;
      const order = stored === undefined ? [] : parseOrder(stored);
      if (order === null) {
        // Left as it is: the read that follows sets it aside, and the copied
        // favorites are listed oldest first meanwhile.
        return;
      }
      const known = new Set(order);
      store.put(
        toOrderRecord([...order, ...copied.map((favorite) => favorite.id).filter((id) => !known.has(id))]),
        ORDER_KEY,
      );
    };
  });
}

/**
 * Copies an older build's payload into IndexedDB. The payload is removed once
 * the copy has committed, and only if it is still the one copied. A payload
 * that could not all be read is returned instead, kept where it is: it is
 * removed only by being set aside.
 */
async function copyLegacyPayload(legacy: LegacyPayload): Promise<UnreadableFavorites | null> {
  const raw = window.localStorage.getItem(legacy.storageKey);
  if (!raw) {
    return null;
  }
  const { favorites, failure } = parseLegacyPayload(raw, legacy);
  if (favorites.length > 0) {
    await copyIntoRecords(favorites);
  }
  if (failure !== null) {
    return { source: legacy.source, raw, reason: failure };
  }
  if (window.localStorage.getItem(legacy.storageKey) === raw) {
    window.localStorage.removeItem(legacy.storageKey);
  }
  return null;
}

/**
 * Reads the stored favorites and their order. Each record that cannot be read
 * is set aside in the same transaction (`moveRecordAside`), so it is never
 * lost nor written over: if one cannot be set aside, none is, and the read
 * rejects.
 */
function readRecords(): Promise<{ favorites: StoredFavorite[]; skipped: number }> {
  return runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
    let favorites: StoredFavorite[] = [];
    let skipped = 0;
    const keysRequest = store.getAllKeys(favoriteKeys());
    const valuesRequest = store.getAll(favoriteKeys());
    const orderRequest = store.get(ORDER_KEY);
    // Requests complete in order: the keys and values have been read by now.
    orderRequest.onsuccess = () => {
      const read: StoredFavorite[] = [];
      for (const [index, value] of valuesRequest.result.entries()) {
        try {
          read.push(toStoredFavorite(favoriteRecordSchema.parse(value)));
        } catch (error) {
          moveRecordAside(store, String(keysRequest.result[index]), 'favorite-record', value, error);
          skipped += 1;
        }
      }
      const order = readOrder(store, orderRequest.result);
      if (order.setAside) {
        skipped += 1;
      }
      favorites = sortByOrder(read, order.ids);
    };
    return () => ({ favorites, skipped });
  });
}

/**
 * Reads the stored favorites, first copying in those an older build kept in
 * localStorage. A favorite that cannot be read is set aside. Rejects when
 * storage fails, the copy included: an older build's payload then stays
 * where it is.
 */
async function load(): Promise<FavoriteLibraryRead> {
  const unreadable: UnreadableFavorites[] = [];
  // Older builds read the templates key only while the favorites key was
  // empty. One beside it is left over from a copy they had made, and copying
  // it now would bring back favorites deleted since: it is set aside instead.
  const favoritesKeyStored = Boolean(window.localStorage.getItem(LEGACY_STORAGE_KEYS.favorites));
  for (const legacy of LEGACY_PAYLOADS) {
    const leftOver =
      legacy.source === 'legacy-favorites' && favoritesKeyStored
        ? window.localStorage.getItem(legacy.storageKey)
        : null;
    if (leftOver) {
      unreadable.push({
        source: legacy.source,
        raw: leftOver,
        reason:
          'These favorites were kept under their old name beside the newer ones, which older builds read instead: they were not copied.',
      });
      continue;
    }
    const found = await copyLegacyPayload(legacy);
    if (found) {
      unreadable.push(found);
    }
  }
  const { favorites, skipped } = await readRecords();
  return { favorites, skipped, unreadable };
}

/** Stores `change` in one transaction: all of it or nothing. */
async function save(change: FavoritesChange): Promise<void> {
  await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
    for (const favorite of change.put ?? []) {
      store.put(toRecord(favorite), favoriteKey(favorite.id));
    }
    for (const id of change.remove ?? []) {
      store.delete(favoriteKey(id));
    }
    if (change.order) {
      store.put(toOrderRecord(change.order), ORDER_KEY);
    }
  });
}

/**
 * Moves an older build's payload that could not all be read into a set-aside
 * record (`setAsideStore`), removing it from localStorage only once the record
 * is stored.
 */
function setAside(unreadable: UnreadableFavorites): Promise<void> {
  const storageKey = LEGACY_STORAGE_KEYS[unreadable.source];
  return moveAside(
    { source: unreadable.source, raw: unreadable.raw, documentId: null, reason: unreadable.reason },
    () => window.localStorage.getItem(storageKey),
    () => window.localStorage.removeItem(storageKey),
  );
}

/** The favorite objects, one IndexedDB record each. */
export const defaultFavoriteLibraryService = { load, save, setAside };
