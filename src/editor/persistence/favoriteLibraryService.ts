import { z } from 'zod';

import { parseCanvasNodes } from '../document/documentSchema';
import type { CanvasNode, DocumentFontReference } from '../document/documentTypes';
import { describeUnreadable, moveAside } from './setAsideStore';

export interface StoredFavorite {
  color?: string;
  createdAt: string;
  fonts: DocumentFontReference[];
  id: string;
  name: string;
  nodes: CanvasNode[];
  updatedAt: string;
}

export interface RawFavoriteLibraryStore {
  read: () => string | null;
  write: (value: string) => void;
  remove: () => void;
}

interface RawLegacyFavoriteLibraryStore {
  read: () => string | null;
  remove: () => void;
}

/** A stored favorites payload that could not be read. It stays stored until it is set aside. */
export interface UnreadableFavorites {
  source: 'favorites' | 'legacy-favorites';
  raw: string;
  reason: string;
}

export interface FavoriteLibraryRead {
  /** The stored favorites: none when the payload could not be read. */
  favorites: StoredFavorite[];
  /** The payload that could not be read, if any: pass it to `setAside`. */
  unreadable: UnreadableFavorites | null;
}

const STORAGE_KEY = 'billboard-builder:favorites:v1';
const LEGACY_STORAGE_KEY = 'billboard-builder:templates:v1';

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

const storedFavoriteLibrarySchema = z.object({
  version: z.literal(1),
  favorites: z.array(storedFavoriteSchema),
});

const legacyStoredFavoriteLibrarySchema = z.object({
  version: z.literal(1),
  templates: z.array(storedFavoriteSchema),
});

function normalizeStoredFavorite(input: z.infer<typeof storedFavoriteSchema>): StoredFavorite {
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

function serializeStoredFavorite(favorite: StoredFavorite) {
  return {
    id: favorite.id,
    name: favorite.name,
    color: favorite.color,
    nodes: favorite.nodes,
    fonts: favorite.fonts,
    createdAt: favorite.createdAt,
    updatedAt: favorite.updatedAt,
  };
}

function parseFavorites(serialized: string): StoredFavorite[] {
  return storedFavoriteLibrarySchema.parse(JSON.parse(serialized)).favorites.map(normalizeStoredFavorite);
}

function parseLegacyFavorites(serialized: string): StoredFavorite[] {
  return legacyStoredFavoriteLibrarySchema
    .parse(JSON.parse(serialized))
    .templates.map(normalizeStoredFavorite);
}

export function createDefaultRawFavoriteLibraryStore(): RawFavoriteLibraryStore {
  return {
    read: () => window.localStorage.getItem(STORAGE_KEY),
    write: (value) => {
      window.localStorage.setItem(STORAGE_KEY, value);
    },
    remove: () => {
      window.localStorage.removeItem(STORAGE_KEY);
    },
  };
}

function createDefaultRawLegacyFavoriteLibraryStore(): RawLegacyFavoriteLibraryStore {
  return {
    read: () => window.localStorage.getItem(LEGACY_STORAGE_KEY),
    remove: () => {
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    },
  };
}

export class FavoriteLibraryService {
  private readonly store: RawFavoriteLibraryStore;
  private readonly legacyStore: RawLegacyFavoriteLibraryStore;

  constructor(
    store: RawFavoriteLibraryStore = createDefaultRawFavoriteLibraryStore(),
    legacyStore: RawLegacyFavoriteLibraryStore = createDefaultRawLegacyFavoriteLibraryStore(),
  ) {
    this.store = store;
    this.legacyStore = legacyStore;
  }

  /**
   * Reads the stored favorites. A payload that cannot be read is left where it
   * is and reported as `unreadable`, never deleted: set it aside with
   * `setAside`. Throws when storage itself refuses to be read.
   */
  load(): FavoriteLibraryRead {
    const serializedFavorites = this.store.read();
    if (serializedFavorites) {
      try {
        return { favorites: parseFavorites(serializedFavorites), unreadable: null };
      } catch (error) {
        return {
          favorites: [],
          unreadable: { source: 'favorites', raw: serializedFavorites, reason: describeUnreadable(error) },
        };
      }
    }

    const serializedLegacyFavorites = this.legacyStore.read();
    if (!serializedLegacyFavorites) {
      return { favorites: [], unreadable: null };
    }

    let favorites: StoredFavorite[];
    try {
      favorites = parseLegacyFavorites(serializedLegacyFavorites);
    } catch (error) {
      return {
        favorites: [],
        unreadable: {
          source: 'legacy-favorites',
          raw: serializedLegacyFavorites,
          reason: describeUnreadable(error),
        },
      };
    }
    try {
      this.save(favorites);
    } catch {
      return { favorites, unreadable: null };
    }
    this.legacyStore.remove();
    return { favorites, unreadable: null };
  }

  /**
   * Moves an unreadable payload into a set-aside record (`setAsideStore`),
   * removing it from where it was only once the record is stored. Until then
   * `save` refuses to write over it.
   */
  setAside(unreadable: UnreadableFavorites): Promise<void> {
    const store = unreadable.source === 'favorites' ? this.store : this.legacyStore;
    return moveAside(
      { source: unreadable.source, raw: unreadable.raw, documentId: null, reason: unreadable.reason },
      () => store.read(),
      () => store.remove(),
    );
  }

  /** Stores `favorites`. Throws, storing nothing, while the stored payload cannot be read. */
  save(favorites: readonly StoredFavorite[]): void {
    const stored = this.store.read();
    if (stored) {
      try {
        parseFavorites(stored);
      } catch {
        throw new Error(
          'The stored favorites could not be read. They are kept, and nothing is saved over them.',
        );
      }
    }
    this.store.write(
      JSON.stringify({
        version: 1,
        favorites: favorites.map(serializeStoredFavorite),
      }),
    );
  }
}

export const defaultFavoriteLibraryService = new FavoriteLibraryService();
