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
      unreadable: null,
    });
    await expect(readRecord('favorite-font:Cal Sans')).resolves.toEqual({ version: 1, ...calSans });

    await removeFavoriteFont('Cal Sans');
    await expect(readFavoriteFonts()).resolves.toEqual({
      fonts: [{ name: 'Georgia', files: [] }],
      skipped: 0,
    });
  });

  it('skips one it cannot read, and never stores over it', async () => {
    await saveFavoriteFont({ name: 'Georgia', files: [] });
    await putRecord('favorite-font:Arial', { version: 7 });

    await expect(loadFavoriteFonts()).resolves.toEqual({
      fonts: [{ name: 'Georgia', files: [] }],
      complete: false,
      unreadable: null,
    });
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
        unreadable: null,
      });
    });

    it('keeps a payload that is not JSON where it is until it is set aside', async () => {
      window.localStorage.setItem(FAVORITE_FONTS_STORAGE_KEY, '{oops');

      await expect(loadFavoriteFonts()).resolves.toEqual({
        fonts: [],
        complete: false,
        unreadable: { raw: '{oops', reason: expect.any(String) },
      });
      expect(window.localStorage.getItem(FAVORITE_FONTS_STORAGE_KEY)).toBe('{oops');
    });
  });
});
