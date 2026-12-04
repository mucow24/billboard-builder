import { IDBObjectStore as FakeIDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument, createRectangleItem } from '../document/documentDefaults';
import { normalizeProjectDocument } from '../document/documentNormalizer';
import { everyItemKindDocument } from '../../test/everyItemKind';
import { freshIndexedDbPerTest } from '../../test/fakeIndexedDb';
import { defaultFavoriteLibraryService as service, type StoredFavorite } from './favoriteLibraryService';
import { CANVAS_STORE_NAME, runTransaction } from './indexedDbEditorDatabase';
import { listSetAside, readSetAside } from './setAsideStore';

const FAVORITES_KEY = 'billboard-builder:favorites:v1';
const TEMPLATES_KEY = 'billboard-builder:templates:v1';

function favorite(id: string, overrides: Partial<StoredFavorite> = {}): StoredFavorite {
  return {
    id,
    name: `Favorite ${id}`,
    color: '#334155',
    nodes: [createRectangleItem({ id: `${id}-rectangle` })],
    fonts: [],
    createdAt: '2026-03-19T12:00:00.000Z',
    updatedAt: '2026-03-19T12:00:00.000Z',
    ...overrides,
  };
}

/** A favorite as an older build stored it: its nodes cannot be read. */
function unreadableFavorite(id: string) {
  return { ...favorite(id), nodes: [{ id: '', kind: 'rectangle' }] };
}

async function saveAll(favorites: StoredFavorite[]) {
  await service.save({ put: favorites, order: favorites.map((entry) => entry.id) });
}

/** Every record of the `canvas` store, by key. */
function storedRecords(): Promise<Map<string, unknown>> {
  return runTransaction(CANVAS_STORE_NAME, 'readonly', (store) => {
    const keys = store.getAllKeys();
    const values = store.getAll();
    return () => new Map(keys.result.map((key, index) => [String(key), values.result[index]]));
  });
}

function putRecord(key: string, value: unknown): Promise<void> {
  return runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
    store.put(value, key);
  });
}

/** The keys a transaction on the `canvas` store writes while `run` runs. */
async function keysWrittenBy(run: () => Promise<unknown>): Promise<string[]> {
  const put = vi.spyOn(FakeIDBObjectStore.prototype, 'put');
  try {
    await run();
    return put.mock.calls.map(([, key]) => String(key));
  } finally {
    put.mockRestore();
  }
}

describe('the favorites library', () => {
  freshIndexedDbPerTest();

  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('stores each favorite in a record of its own, and their order in another', async () => {
    await saveAll([favorite('a'), favorite('b')]);

    expect([...(await storedRecords()).keys()].sort()).toEqual([
      'favorite-order',
      'favorite:a',
      'favorite:b',
    ]);
    await expect(service.load()).resolves.toEqual({
      favorites: [favorite('a'), favorite('b')],
      skipped: 0,
      unreadable: [],
    });
  });

  it('keeps the nodes of every item kind, and their fonts, through save and load', async () => {
    // A generator takes the size of its canvas, and a favorite is read without
    // one: the nodes are those of the fixture on a canvas of the default size.
    const { nodes, fonts } = normalizeProjectDocument({
      ...everyItemKindDocument(),
      canvas: createDefaultProjectDocument().canvas,
    });
    await saveAll([favorite('every-kind', { nodes, fonts })]);

    const { favorites } = await service.load();

    expect(favorites).toEqual([favorite('every-kind', { nodes, fonts })]);
  });

  it('writes only what a change touches', async () => {
    await saveAll([favorite('a'), favorite('b')]);

    await expect(
      keysWrittenBy(() => service.save({ put: [favorite('b', { name: 'Renamed' })] })),
    ).resolves.toEqual(['favorite:b']);
    await expect(keysWrittenBy(() => service.save({ order: ['b', 'a'] }))).resolves.toEqual([
      'favorite-order',
    ]);
    expect((await service.load()).favorites.map((entry) => entry.name)).toEqual([
      'Renamed',
      'Favorite a',
    ]);
  });

  it('skips a favorite it cannot read, keeps the others, and never writes over it', async () => {
    await saveAll([favorite('a'), favorite('b')]);
    const unreadable = { version: 1, ...unreadableFavorite('broken') };
    await putRecord('favorite:broken', unreadable);

    await expect(service.load()).resolves.toEqual({
      favorites: [favorite('a'), favorite('b')],
      skipped: 1,
      unreadable: [],
    });

    // Whatever is done with the others, it stays exactly as it was stored.
    await service.save({ put: [favorite('c')], order: ['a', 'b', 'c'] });
    await service.save({ put: [favorite('a', { name: 'Renamed' })] });
    await service.save({ remove: ['b'], order: ['c', 'a'] });

    expect((await storedRecords()).get('favorite:broken')).toEqual(unreadable);
    expect((await service.load()).favorites.map((entry) => entry.id)).toEqual(['c', 'a']);
  });

  it('lists favorites the stored order does not, last and oldest first', async () => {
    await saveAll([favorite('a'), favorite('b')]);
    // Stored by another tab, which kept its own order.
    await service.save({ put: [favorite('late', { createdAt: '2026-05-01T00:00:00.000Z' })] });
    await service.save({ put: [favorite('early', { createdAt: '2026-04-01T00:00:00.000Z' })] });

    expect((await service.load()).favorites.map((entry) => entry.id)).toEqual([
      'a',
      'b',
      'early',
      'late',
    ]);
  });

  describe('what older builds kept in localStorage', () => {
    it('is copied once, in its order, and removed once the copy has committed', async () => {
      window.localStorage.setItem(
        FAVORITES_KEY,
        JSON.stringify({ version: 1, favorites: [favorite('b'), favorite('a')] }),
      );

      await expect(service.load()).resolves.toEqual({
        favorites: [favorite('b'), favorite('a')],
        skipped: 0,
        unreadable: [],
      });
      expect(window.localStorage.getItem(FAVORITES_KEY)).toBeNull();
      expect((await service.load()).favorites.map((entry) => entry.id)).toEqual(['b', 'a']);
    });

    it('is copied from the templates key of still older builds', async () => {
      window.localStorage.setItem(
        TEMPLATES_KEY,
        JSON.stringify({ version: 1, templates: [favorite('legacy')] }),
      );

      expect((await service.load()).favorites).toEqual([favorite('legacy')]);
      expect(window.localStorage.getItem(TEMPLATES_KEY)).toBeNull();
    });

    it('is never copied over a favorite already stored', async () => {
      await saveAll([favorite('a', { name: 'Renamed since' })]);
      window.localStorage.setItem(
        FAVORITES_KEY,
        JSON.stringify({ version: 1, favorites: [favorite('a'), favorite('b')] }),
      );

      expect((await service.load()).favorites.map((entry) => entry.name)).toEqual([
        'Renamed since',
        'Favorite b',
      ]);
    });

    it('stays in localStorage when the copy cannot be stored', async () => {
      const payload = JSON.stringify({ version: 1, favorites: [favorite('a')] });
      window.localStorage.setItem(FAVORITES_KEY, payload);
      vi.stubGlobal('indexedDB', {
        open: () => {
          throw new DOMException('Storage is unavailable.', 'UnknownError');
        },
      });

      await expect(service.load()).rejects.toThrow('Storage is unavailable.');
      expect(window.localStorage.getItem(FAVORITES_KEY)).toBe(payload);
    });

    it('keeps the favorites it can read when one cannot be, and sets the payload aside whole', async () => {
      const payload = JSON.stringify({
        version: 1,
        favorites: [favorite('a'), unreadableFavorite('broken'), favorite('b')],
      });
      window.localStorage.setItem(FAVORITES_KEY, payload);

      const read = await service.load();

      expect(read.favorites).toEqual([favorite('a'), favorite('b')]);
      expect(read.unreadable).toEqual([
        { source: 'favorites', raw: payload, reason: expect.stringContaining('Favorite 2 of 3') },
      ]);
      // Removed only by being set aside.
      expect(window.localStorage.getItem(FAVORITES_KEY)).toBe(payload);

      await service.setAside(read.unreadable[0]!);

      expect(window.localStorage.getItem(FAVORITES_KEY)).toBeNull();
      const [record] = await listSetAside();
      await expect(readSetAside(record!.id)).resolves.toMatchObject({
        source: 'favorites',
        raw: payload,
      });
      expect((await service.load()).favorites).toEqual([favorite('a'), favorite('b')]);
    });

    it('keeps a payload that is not JSON where it is until it is set aside', async () => {
      window.localStorage.setItem(FAVORITES_KEY, '{oops');

      const read = await service.load();

      expect(read).toEqual({
        favorites: [],
        skipped: 0,
        unreadable: [{ source: 'favorites', raw: '{oops', reason: expect.any(String) }],
      });
      expect(window.localStorage.getItem(FAVORITES_KEY)).toBe('{oops');

      await service.setAside(read.unreadable[0]!);

      expect(window.localStorage.getItem(FAVORITES_KEY)).toBeNull();
      await expect(listSetAside()).resolves.toEqual([
        expect.objectContaining({ source: 'favorites' }),
      ]);
    });

    it('sets a templates payload it cannot read aside from the templates key', async () => {
      window.localStorage.setItem(TEMPLATES_KEY, '{"version":1,"templates":7}');

      const read = await service.load();

      expect(read.unreadable).toEqual([
        expect.objectContaining({ source: 'legacy-favorites', raw: '{"version":1,"templates":7}' }),
      ]);
      await service.setAside(read.unreadable[0]!);
      expect(window.localStorage.getItem(TEMPLATES_KEY)).toBeNull();
      await expect(listSetAside()).resolves.toEqual([
        expect.objectContaining({ source: 'legacy-favorites' }),
      ]);
    });
  });
});
