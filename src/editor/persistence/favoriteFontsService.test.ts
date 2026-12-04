import { IDBObjectStore as FakeIDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { freshIndexedDbPerTest } from '../../test/fakeIndexedDb';
import {
  FAVORITE_FONTS_STORAGE_KEY,
  loadFavoriteFonts,
  readFavoriteFonts,
  removeFavoriteFont,
  saveFavoriteFont,
  setAsideFavoriteFonts,
} from './favoriteFontsService';
import { CANVAS_STORE_NAME, runTransaction } from './indexedDbEditorDatabase';
import { listSetAside, readSetAside } from './setAsideStore';

const calSans = {
  name: 'Cal Sans',
  files: [{ family: 'Cal Sans', sourceName: 'CalSans-Regular.ttf', kind: 'uploaded' as const }],
};

function putRecord(key: string, value: unknown): Promise<void> {
  return runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
    store.put(value, key);
  });
}

function readRecord(key: string): Promise<unknown> {
  return runTransaction<unknown>(CANVAS_STORE_NAME, 'readonly', (store) => store.get(key));
}

/** Every record of the `canvas` store, by key. */
function storedRecords(): Promise<Map<string, unknown>> {
  return runTransaction(CANVAS_STORE_NAME, 'readonly', (store) => {
    const keys = store.getAllKeys();
    const values = store.getAll();
    return () => new Map(keys.result.map((key, index) => [String(key), values.result[index]]));
  });
}

describe('the favorite fonts', () => {
  freshIndexedDbPerTest();

  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('stores each in a record of its own, keyed by name, and lists them by name', async () => {
    await saveFavoriteFont({ name: 'Georgia', files: [] });
    await saveFavoriteFont(calSans);

    await expect(loadFavoriteFonts()).resolves.toEqual({
      fonts: [calSans, { name: 'Georgia', files: [] }],
      complete: true,
      skipped: 0,
      unreadable: null,
    });
    await expect(readRecord('favorite-font:Cal Sans')).resolves.toEqual({ version: 1, ...calSans });

    await removeFavoriteFont('Cal Sans');
    await expect(readFavoriteFonts()).resolves.toEqual({
      fonts: [{ name: 'Georgia', files: [] }],
      skipped: 0,
    });
  });

  it('sets aside one it cannot read, as stored, in its place, and keeps the others', async () => {
    await saveFavoriteFont({ name: 'Georgia', files: [] });
    await saveFavoriteFont(calSans);
    await putRecord('favorite-font:Arial', { version: 7 });
    const before = await storedRecords();

    await expect(loadFavoriteFonts()).resolves.toEqual({
      fonts: [calSans, { name: 'Georgia', files: [] }],
      complete: false,
      skipped: 1,
      unreadable: null,
    });

    const after = await storedRecords();
    expect([...after.keys()].filter((key) => key.startsWith('unreadable:'))).toHaveLength(1);
    expect(after.has('favorite-font:Arial')).toBe(false);
    // The others are exactly as they were.
    for (const key of ['favorite-font:Georgia', 'favorite-font:Cal Sans']) {
      expect(after.get(key)).toEqual(before.get(key));
    }
    const [summary] = await listSetAside();
    expect(summary).toMatchObject({
      source: 'favorite-font-record',
      name: 'Arial',
      documentId: null,
      reason: expect.stringContaining('favorite-font:Arial'),
    });
    await expect(readSetAside(summary!.id)).resolves.toMatchObject({ raw: { version: 7 } });

    // Read again, it is not set aside a second time, and the name is free.
    await expect(readFavoriteFonts()).resolves.toMatchObject({ skipped: 0 });
    await expect(listSetAside()).resolves.toHaveLength(1);
    await saveFavoriteFont({ name: 'Arial', files: [] });
    await expect(readRecord('favorite-font:Arial')).resolves.toEqual({ version: 1, name: 'Arial', files: [] });
  });

  it('sets aside every one it cannot read or none, in one transaction', async () => {
    await saveFavoriteFont({ name: 'Georgia', files: [] });
    await putRecord('favorite-font:Arial', { version: 7 });
    await putRecord('favorite-font:Verdana', 'not a font');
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
    await expect(loadFavoriteFonts()).rejects.toMatchObject({ name: 'AbortError' });
    vi.restoreAllMocks();

    expect(setAsidePuts).toBe(2);
    expect(await storedRecords()).toEqual(before);
  });

  it('never stores over one it cannot read that has not been set aside yet', async () => {
    await putRecord('favorite-font:Arial', { version: 7 });

    await expect(saveFavoriteFont({ name: 'Arial', files: [] })).rejects.toThrow('could not be read');
    await expect(readRecord('favorite-font:Arial')).resolves.toEqual({ version: 7 });
  });

  describe('what older builds kept in localStorage', () => {
    it('is copied once, and removed once the copy has committed', async () => {
      window.localStorage.setItem(
        FAVORITE_FONTS_STORAGE_KEY,
        JSON.stringify({ version: 1, fonts: [{ name: 'Georgia', files: [] }, calSans] }),
      );

      await expect(loadFavoriteFonts()).resolves.toEqual({
        fonts: [calSans, { name: 'Georgia', files: [] }],
        complete: true,
        skipped: 0,
        unreadable: null,
      });
      expect(window.localStorage.getItem(FAVORITE_FONTS_STORAGE_KEY)).toBeNull();
    });

    it('is never copied over a favorite already stored', async () => {
      await saveFavoriteFont({ name: 'Cal Sans', files: [] });
      window.localStorage.setItem(
        FAVORITE_FONTS_STORAGE_KEY,
        JSON.stringify({ version: 1, fonts: [calSans] }),
      );

      expect((await loadFavoriteFonts()).fonts).toEqual([{ name: 'Cal Sans', files: [] }]);
    });

    it('stays in localStorage when the copy cannot be stored', async () => {
      const payload = JSON.stringify({ version: 1, fonts: [calSans] });
      window.localStorage.setItem(FAVORITE_FONTS_STORAGE_KEY, payload);
      vi.stubGlobal('indexedDB', {
        open: () => {
          throw new DOMException('Storage is unavailable.', 'UnknownError');
        },
      });

      await expect(loadFavoriteFonts()).rejects.toThrow('Storage is unavailable.');
      expect(window.localStorage.getItem(FAVORITE_FONTS_STORAGE_KEY)).toBe(payload);
    });

    it('keeps the fonts it can read when one cannot be, and sets the payload aside whole', async () => {
      const payload = JSON.stringify({ version: 1, fonts: [calSans, { name: '' }] });
      window.localStorage.setItem(FAVORITE_FONTS_STORAGE_KEY, payload);

      const read = await loadFavoriteFonts();

      expect(read).toEqual({
        fonts: [calSans],
        complete: false,
        skipped: 0,
        unreadable: { raw: payload, reason: expect.stringContaining('Favorite font 2 of 2') },
      });
      expect(window.localStorage.getItem(FAVORITE_FONTS_STORAGE_KEY)).toBe(payload);

      await setAsideFavoriteFonts(read.unreadable!);

      expect(window.localStorage.getItem(FAVORITE_FONTS_STORAGE_KEY)).toBeNull();
      const [record] = await listSetAside();
      await expect(readSetAside(record!.id)).resolves.toMatchObject({
        source: 'favorite-fonts',
        raw: payload,
      });
      await expect(loadFavoriteFonts()).resolves.toEqual({
        fonts: [calSans],
        complete: true,
        skipped: 0,
        unreadable: null,
      });
    });

    it('keeps a payload that is not JSON where it is until it is set aside', async () => {
      window.localStorage.setItem(FAVORITE_FONTS_STORAGE_KEY, '{oops');

      await expect(loadFavoriteFonts()).resolves.toEqual({
        fonts: [],
        complete: false,
        skipped: 0,
        unreadable: { raw: '{oops', reason: expect.any(String) },
      });
      expect(window.localStorage.getItem(FAVORITE_FONTS_STORAGE_KEY)).toBe('{oops');
    });
  });
});
