import { describe, expect, it, vi } from 'vitest';

import {
  createGroupNode,
  createRectangleItem,
  createTextItem,
} from '../document/documentDefaults';
import { freshIndexedDbPerTest } from '../../test/fakeIndexedDb';
import {
  FavoriteLibraryService,
  type RawFavoriteLibraryStore,
} from './favoriteLibraryService';
import { listSetAside, readSetAside } from './setAsideStore';

function createMockStore(
  overrides: Partial<RawFavoriteLibraryStore> = {},
): RawFavoriteLibraryStore {
  return {
    remove: vi.fn(),
    read: vi.fn(() => null),
    write: vi.fn(),
    ...overrides,
  };
}

function createMockLegacyStore(
  overrides: Partial<{ remove: () => void; read: () => string | null }> = {},
) {
  return {
    remove: vi.fn(),
    read: vi.fn(() => null),
    ...overrides,
  };
}

describe('FavoriteLibraryService', () => {
  it('round-trips stored favorites through the local library payload', () => {
    let serializedFavorites: string | null = null;
    const store = createMockStore({
      read: vi.fn(() => serializedFavorites),
      write: vi.fn((value: string) => {
        serializedFavorites = value;
      }),
    });
    const service = new FavoriteLibraryService(store);
    const child = createRectangleItem({ id: 'child-node' });
    const group = createGroupNode([child], 'Favorite Group');
    group.id = 'group-node';

    service.save([
      {
        id: 'favorite-1',
        name: 'Group favorite',
        nodes: [group],
        fonts: [
          {
            family: 'Poster Sans',
            sourceName: 'PosterSans-Regular.ttf',
            kind: 'uploaded',
          },
        ],
        createdAt: '2026-03-19T12:00:00.000Z',
        updatedAt: '2026-03-19T12:00:00.000Z',
      },
    ]);

    expect(service.load().favorites).toEqual([
      {
        id: 'favorite-1',
        name: 'Group favorite',
        nodes: [group],
        fonts: [
          {
            family: 'Poster Sans',
            sourceName: 'PosterSans-Regular.ttf',
            kind: 'uploaded',
          },
        ],
        createdAt: '2026-03-19T12:00:00.000Z',
        updatedAt: '2026-03-19T12:00:00.000Z',
      },
    ]);
  });

  it('keeps a stored payload that is not JSON, and reports it unreadable', () => {
    const store = createMockStore({ read: vi.fn(() => '{oops') });
    const service = new FavoriteLibraryService(store);

    expect(service.load()).toEqual({
      favorites: [],
      unreadable: { source: 'favorites', raw: '{oops', reason: expect.any(String) },
    });
    expect(store.remove).not.toHaveBeenCalled();
  });

  it('never saves over a stored payload it cannot read', () => {
    let serializedFavorites: string | null = '{oops';
    const store = createMockStore({
      read: vi.fn(() => serializedFavorites),
      write: vi.fn((value: string) => {
        serializedFavorites = value;
      }),
    });
    const service = new FavoriteLibraryService(store);

    expect(() => service.save([])).toThrow('could not be read');
    expect(serializedFavorites).toBe('{oops');
  });

  it('keeps a payload whose favorite nodes cannot be read, and reports it unreadable', () => {
    const invalidFavoritePayload = JSON.stringify({
      version: 1,
      favorites: [
        {
          id: 'favorite-1',
          name: 'Broken',
          nodes: [{ id: '', kind: 'rectangle' }],
          fonts: [],
          createdAt: '2026-03-19T12:00:00.000Z',
          updatedAt: '2026-03-19T12:00:00.000Z',
        },
      ],
    });
    const store = createMockStore({ read: vi.fn(() => invalidFavoritePayload) });
    const service = new FavoriteLibraryService(store);

    expect(service.load()).toEqual({
      favorites: [],
      unreadable: expect.objectContaining({ source: 'favorites', raw: invalidFavoritePayload }),
    });
    expect(store.remove).not.toHaveBeenCalled();
  });

  it('keeps a legacy templates payload it cannot read, and reports it unreadable', () => {
    const legacyStore = createMockLegacyStore({ read: vi.fn(() => '{"version":1,"templates":7}') });
    const service = new FavoriteLibraryService(createMockStore(), legacyStore);

    expect(service.load()).toEqual({
      favorites: [],
      unreadable: expect.objectContaining({
        source: 'legacy-favorites',
        raw: '{"version":1,"templates":7}',
      }),
    });
    expect(legacyStore.remove).not.toHaveBeenCalled();
  });

  describe('setting an unreadable payload aside', () => {
    freshIndexedDbPerTest();

    it('moves it into a set-aside record, after which favorites can be saved again', async () => {
      let serializedFavorites: string | null = '{oops';
      const store = createMockStore({
        read: vi.fn(() => serializedFavorites),
        write: vi.fn((value: string) => {
          serializedFavorites = value;
        }),
        remove: vi.fn(() => {
          serializedFavorites = null;
        }),
      });
      const service = new FavoriteLibraryService(store);
      const { unreadable } = service.load();

      await service.setAside(unreadable!);

      expect(serializedFavorites).toBeNull();
      const [record] = await listSetAside();
      await expect(readSetAside(record!.id)).resolves.toMatchObject({
        source: 'favorites',
        raw: '{oops',
      });
      service.save([]);
      expect(service.load()).toEqual({ favorites: [], unreadable: null });
    });

    it('moves a legacy payload out of the legacy key', async () => {
      let legacyPayload: string | null = '{oops';
      const legacyStore = createMockLegacyStore({
        read: vi.fn(() => legacyPayload),
        remove: vi.fn(() => {
          legacyPayload = null;
        }),
      });
      const service = new FavoriteLibraryService(createMockStore(), legacyStore);

      await service.setAside(service.load().unreadable!);

      expect(legacyPayload).toBeNull();
      await expect(listSetAside()).resolves.toEqual([
        expect.objectContaining({ source: 'legacy-favorites' }),
      ]);
    });
  });

  it('migrates legacy template storage into favorites storage', () => {
    const legacySerializedFavorites = JSON.stringify({
      version: 1,
      templates: [
        {
          id: 'legacy-favorite-1',
          name: 'Legacy favorite',
          nodes: [createRectangleItem({ id: 'legacy-rect' })],
          fonts: [],
          createdAt: '2026-03-19T12:00:00.000Z',
          updatedAt: '2026-03-19T12:00:00.000Z',
        },
      ],
    });
    let serializedFavorites: string | null = null;
    const store = createMockStore({
      read: vi.fn(() => serializedFavorites),
      write: vi.fn((value: string) => {
        serializedFavorites = value;
      }),
    });
    const legacyStore = createMockLegacyStore({
      read: vi.fn(() => legacySerializedFavorites),
    });
    const service = new FavoriteLibraryService(store, legacyStore);

    expect(service.load().favorites).toEqual([
      expect.objectContaining({
        id: 'legacy-favorite-1',
        name: 'Legacy favorite',
      }),
    ]);
    expect(store.write).toHaveBeenCalledWith(expect.stringContaining('"favorites"'));
    expect(legacyStore.remove).toHaveBeenCalledOnce();
  });

  it('does not clear legacy template storage when migrating favorites cannot be rewritten', () => {
    const legacySerializedFavorites = JSON.stringify({
      version: 1,
      templates: [
        {
          id: 'legacy-favorite-1',
          name: 'Legacy favorite',
          nodes: [createRectangleItem({ id: 'legacy-rect' })],
          fonts: [],
          createdAt: '2026-03-19T12:00:00.000Z',
          updatedAt: '2026-03-19T12:00:00.000Z',
        },
      ],
    });
    const store = createMockStore({
      write: vi.fn(() => {
        throw new Error('quota nope');
      }),
    });
    const legacyStore = createMockLegacyStore({
      read: vi.fn(() => legacySerializedFavorites),
    });
    const service = new FavoriteLibraryService(store, legacyStore);

    expect(service.load().favorites).toEqual([
      expect.objectContaining({
        id: 'legacy-favorite-1',
        name: 'Legacy favorite',
      }),
    ]);
    expect(legacyStore.remove).not.toHaveBeenCalled();
  });

  it('preserves text favorite font references through a round trip', () => {
    let serializedFavorites: string | null = null;
    const store = createMockStore({
      read: vi.fn(() => serializedFavorites),
      write: vi.fn((value: string) => {
        serializedFavorites = value;
      }),
    });
    const service = new FavoriteLibraryService(store);
    const text = createTextItem({
      id: 'text-node',
      fontFamily: 'Poster Sans',
    });

    service.save([
      {
        id: 'favorite-1',
        name: 'Text favorite',
        nodes: [text],
        fonts: [
          {
            family: 'Poster Sans',
            sourceName: 'PosterSans-Regular.ttf',
            kind: 'uploaded',
          },
        ],
        createdAt: '2026-03-19T12:00:00.000Z',
        updatedAt: '2026-03-19T12:00:00.000Z',
      },
    ]);

    expect(service.load().favorites[0]?.fonts).toEqual([
      {
        family: 'Poster Sans',
        sourceName: 'PosterSans-Regular.ttf',
        kind: 'uploaded',
      },
    ]);
  });
});
