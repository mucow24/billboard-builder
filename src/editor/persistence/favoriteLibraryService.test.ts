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

  it('sets aside a favorite it cannot read, as stored, in its place, and keeps the others', async () => {
    await saveAll([favorite('a'), favorite('b')]);
    const unreadable = { version: 1, ...unreadableFavorite('broken') };
    await putRecord('favorite:broken', unreadable);
    const before = await storedRecords();

    await expect(service.load()).resolves.toEqual({
      favorites: [favorite('a'), favorite('b')],
      skipped: 1,
      unreadable: [],
    });

    const after = await storedRecords();
    const setAsideKeys = [...after.keys()].filter((key) => key.startsWith('unreadable:'));
    expect(setAsideKeys).toHaveLength(1);
    expect(after.has('favorite:broken')).toBe(false);
    // The others are exactly as they were.
    for (const key of ['favorite:a', 'favorite:b', 'favorite-order']) {
      expect(after.get(key)).toEqual(before.get(key));
    }
    const [summary] = await listSetAside();
    expect(summary).toMatchObject({
      source: 'favorite-record',
      documentId: null,
      reason: expect.stringContaining('favorite:broken'),
    });
    await expect(readSetAside(summary!.id)).resolves.toMatchObject({ raw: unreadable });

    // Read again, it is not set aside a second time.
    await expect(service.load()).resolves.toMatchObject({ skipped: 0 });
    await expect(listSetAside()).resolves.toHaveLength(1);
  });

  it('sets aside every favorite it cannot read or none, in one transaction', async () => {
    await saveAll([favorite('a')]);
    await putRecord('favorite:broken-1', { version: 1, ...unreadableFavorite('broken-1') });
    await putRecord('favorite:broken-2', 'not a favorite');
    const before = await storedRecords();
    // The second set-aside record cannot be stored, after the first has been
    // queued and its favorite deleted.
    const put = FakeIDBObjectStore.prototype.put;
    let setAsidePuts = 0;
    vi.spyOn(FakeIDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (String(key).startsWith('unreadable:') && ++setAsidePuts === 2) {
        throw new DOMException('Quota exceeded.', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    });

    // Thrown in a request's callback, the error aborts the transaction.
    await expect(service.load()).rejects.toMatchObject({ name: 'AbortError' });
    vi.restoreAllMocks();

    expect(setAsidePuts).toBe(2);
    expect(await storedRecords()).toEqual(before);
  });

  it('sets aside an order it cannot read, lists the favorites oldest first, and saves a new one', async () => {
    await saveAll([
      favorite('b', { createdAt: '2026-03-01T00:00:00.000Z' }),
      favorite('a', { createdAt: '2026-03-02T00:00:00.000Z' }),
    ]);
    await putRecord('favorite-order', { version: 9 });
    const before = await storedRecords();

    const read = await service.load();

    expect(read.favorites.map((entry) => entry.id)).toEqual(['b', 'a']);
    expect(read.skipped).toBe(1);
    const after = await storedRecords();
    expect(after.has('favorite-order')).toBe(false);
    expect(after.get('favorite:a')).toEqual(before.get('favorite:a'));
    expect(after.get('favorite:b')).toEqual(before.get('favorite:b'));
    const [summary] = await listSetAside();
    expect(summary).toMatchObject({
      source: 'favorite-order-record',
      reason: expect.stringContaining('favorite-order'),
    });
    await expect(readSetAside(summary!.id)).resolves.toMatchObject({ raw: { version: 9 } });

    // The next save stores an order of its own; what was set aside stays.
    await service.save({ order: ['a', 'b'] });
    expect((await service.load()).favorites.map((entry) => entry.id)).toEqual(['a', 'b']);
    await expect(listSetAside()).resolves.toHaveLength(1);
  });

  it('sets aside an unreadable favorite and an unreadable order together or not at all', async () => {
    await saveAll([favorite('a')]);
    await putRecord('favorite:broken', { version: 1, ...unreadableFavorite('broken') });
    await putRecord('favorite-order', 'not an order');
    const before = await storedRecords();
    // The order's set-aside record cannot be stored, after the favorite's has
    // been queued and the favorite deleted.
    const put = FakeIDBObjectStore.prototype.put;
    let setAsidePuts = 0;
    vi.spyOn(FakeIDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (String(key).startsWith('unreadable:') && ++setAsidePuts === 2) {
        throw new DOMException('Quota exceeded.', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    });

    await expect(service.load()).rejects.toMatchObject({ name: 'AbortError' });
    vi.restoreAllMocks();

    expect(setAsidePuts).toBe(2);
    expect(await storedRecords()).toEqual(before);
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

    it('sets the templates key aside, uncopied, beside the favorites key, as older builds ignored it then', async () => {
      const templates = JSON.stringify({ version: 1, templates: [favorite('deleted-since')] });
      window.localStorage.setItem(TEMPLATES_KEY, templates);
      window.localStorage.setItem(FAVORITES_KEY, JSON.stringify({ version: 1, favorites: [favorite('a')] }));

      const read = await service.load();

      // Left over from a copy an older build made: copying it would bring back
      // favorites deleted since.
      expect(read.favorites).toEqual([favorite('a')]);
      expect(read.unreadable).toEqual([
        { source: 'legacy-favorites', raw: templates, reason: expect.stringContaining('older builds') },
      ]);
      await service.setAside(read.unreadable[0]!);
      expect(window.localStorage.getItem(TEMPLATES_KEY)).toBeNull();
      expect((await service.load()).favorites).toEqual([favorite('a')]);
    });

    it('is copied without writing over an order it cannot read, which is then set aside', async () => {
      await putRecord('favorite-order', { version: 9 });
      window.localStorage.setItem(
        FAVORITES_KEY,
        JSON.stringify({ version: 1, favorites: [favorite('a')] }),
      );

      const read = await service.load();

      expect(read.favorites).toEqual([favorite('a')]);
      expect(read.skipped).toBe(1);
      expect(window.localStorage.getItem(FAVORITES_KEY)).toBeNull();
      const [summary] = await listSetAside();
      await expect(readSetAside(summary!.id)).resolves.toMatchObject({
        source: 'favorite-order-record',
        raw: { version: 9 },
      });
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
