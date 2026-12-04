import { act, renderHook, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { UploadedFont } from '../editor/document/documentTypes';
import {
  FAVORITE_FONTS_STORAGE_KEY,
  readFavoriteFonts,
  removeFavoriteFont,
  saveFavoriteFont,
} from '../editor/persistence/favoriteFontsService';
import * as favoriteFontsService from '../editor/persistence/favoriteFontsService';
import { CANVAS_STORE_NAME, runTransaction } from '../editor/persistence/indexedDbEditorDatabase';
import { listSetAside, readSetAside } from '../editor/persistence/setAsideStore';
import { freshIndexedDbPerTest } from '../test/fakeIndexedDb';
import { useEditorStore } from '../editor/state/store';
import { resetAppStatus, selectAllStorageRead, useAppStatus } from './appStatus';
import * as uploadedFontPersistence from './uploadedFontPersistence';
import {
  addImportedFontFiles,
  collectImportedFontFiles,
  toggleFavoriteFontIn,
  useFavoriteFontsController,
} from './useFavoriteFontsController';

const AVAILABLE_FONTS: UploadedFont[] = [
  { family: 'Barlow', sourceName: 'Barlow-Regular.ttf', weight: '400', style: 'normal', kind: 'bundled' },
  { family: 'Cal Sans', sourceName: 'CalSans-Regular.ttf', weight: '400', style: 'normal', kind: 'uploaded' },
  { family: 'Cal Sans', sourceName: 'CalSans-Italic.ttf', weight: '400', style: 'italic', kind: 'uploaded' },
  // A Bold file is listed under its family and as its "<Family> Bold" entry.
  { family: 'Cal Sans', sourceName: 'CalSans-Bold.ttf', weight: '700', style: 'normal', kind: 'uploaded' },
  { family: 'Cal Sans Bold', sourceName: 'CalSans-Bold.ttf', weight: '400', style: 'normal', kind: 'uploaded' },
  { family: 'Other', sourceName: 'Other.ttf', weight: '400', style: 'normal', kind: 'uploaded' },
];

/** The names of the stored favorite fonts, by name. */
async function storedNames(): Promise<string[]> {
  return (await readFavoriteFonts()).fonts.map((favorite) => favorite.name);
}

function renderController(registerAvailableFont = vi.fn(), setErrorMessage = vi.fn()) {
  return renderHook(() =>
    useFavoriteFontsController({
      availableFonts: useEditorStore.getState().editor.session.availableFonts,
      registerAvailableFont,
      setErrorMessage,
    }),
  );
}

/** Renders the controller and waits for it to have read the stored favorites. */
async function renderReadController(registerAvailableFont = vi.fn(), setErrorMessage = vi.fn()) {
  const rendered = renderController(registerAvailableFont, setErrorMessage);
  await waitFor(() => expect(rendered.result.current.favoriteFontsReady).toBe(true));
  return rendered;
}

describe('favorite fonts', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('finds the imported files behind a row of the menu, and none for bundled fonts', () => {
    expect(
      collectImportedFontFiles('Cal Sans', AVAILABLE_FONTS).map(
        (file) => `${file.family}|${file.sourceName}|${file.kind}`,
      ),
    ).toEqual([
      'Cal Sans|CalSans-Regular.ttf|uploaded',
      'Cal Sans|CalSans-Italic.ttf|uploaded',
      'Cal Sans|CalSans-Bold.ttf|uploaded',
      'Cal Sans Bold|CalSans-Bold.ttf|uploaded',
    ]);
    expect(collectImportedFontFiles('Barlow', AVAILABLE_FONTS)).toEqual([]);
  });

  it('adds a row that is not a favorite and removes one that is', () => {
    const added = toggleFavoriteFontIn([{ name: 'Arial', files: [] }], 'Barlow', []);
    expect(added.map((favorite) => favorite.name)).toEqual(['Arial', 'Barlow']);
    expect(toggleFavoriteFontIn(added, 'Arial', []).map((favorite) => favorite.name)).toEqual([
      'Barlow',
    ]);
  });

  it('adds a weight imported later to the files of its starred family', () => {
    const favorites = [
      { name: 'Cal Sans', files: [{ family: 'Cal Sans', sourceName: 'CalSans-Regular.ttf', kind: 'uploaded' as const }] },
      { name: 'Arial', files: [] },
    ];

    const next = addImportedFontFiles(favorites, AVAILABLE_FONTS);

    expect(next[0].files.map((file) => file.sourceName)).toEqual([
      'CalSans-Regular.ttf',
      'CalSans-Italic.ttf',
      'CalSans-Bold.ttf',
      'CalSans-Bold.ttf',
    ]);
    expect(next[1]).toBe(favorites[1]);
    // Nothing to add: the same list, so nothing is stored again.
    expect(addImportedFontFiles(next, AVAILABLE_FONTS)).toBe(next);
  });

  describe('in the browser', () => {
    freshIndexedDbPerTest();

    it('lists what it set aside before the favorites count as read, under StrictMode too', async () => {
      // StrictMode's first mount reads, and sets this aside, then is
      // cancelled: the mount that is kept finds nothing left to set aside.
      await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
        store.put({ version: 7 }, 'favorite-font:Arial');
      });
      // Startup listed what was set aside before the favorites were read.
      resetAppStatus({ setAside: [] });
      const { result } = renderHook(
        () =>
          useFavoriteFontsController({
            availableFonts: [],
            registerAvailableFont: vi.fn(),
            setErrorMessage: vi.fn(),
          }),
        { wrapper: StrictMode },
      );

      await waitFor(() => expect(result.current.favoriteFontsReady).toBe(true));

      // Read once they count as read: uploaded fonts are pruned only when this is true.
      expect(useAppStatus.getState().setAside).toEqual([
        expect.objectContaining({ source: 'favorite-font-record' }),
      ]);
      expect(selectAllStorageRead(useAppStatus.getState())).toBe(false);
      resetAppStatus();
    });

    it('says so on screen when the favorites cannot be read', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.stubGlobal('indexedDB', undefined);
      const setErrorMessage = vi.fn();

      const { result } = await renderReadController(vi.fn(), setErrorMessage);

      expect(result.current.favoriteFontNames).toBeNull();
      expect(setErrorMessage).toHaveBeenCalledWith(
        'Failed to load favorite fonts: IndexedDB is unavailable.',
      );
    });

    it("says so on screen when an older build's payload it cannot read cannot be set aside", async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      window.localStorage.setItem(FAVORITE_FONTS_STORAGE_KEY, '{oops');
      vi.spyOn(favoriteFontsService, 'setAsideFavoriteFonts').mockRejectedValue(new Error('Quota exceeded.'));
      const setErrorMessage = vi.fn();

      await renderReadController(vi.fn(), setErrorMessage);

      await waitFor(() =>
        expect(setErrorMessage).toHaveBeenCalledWith(
          'Favorite fonts that could not be read could not be set aside: Quota exceeded.',
        ),
      );
      // Kept where it was.
      expect(window.localStorage.getItem(FAVORITE_FONTS_STORAGE_KEY)).toBe('{oops');
    });

    it('shows no stars until the stored favorites have been read', async () => {
      await saveFavoriteFont({ name: 'Arial', files: [] });
      const { result } = renderController();

      expect(result.current.favoriteFontNames).toBeNull();
      expect(result.current.favoriteFontsReady).toBe(false);
      // Nothing to click yet: a toggle changes nothing.
      act(() => result.current.toggleFavoriteFont('Arial'));

      await waitFor(() => expect(result.current.favoriteFontNames).toEqual(['Arial']));
      expect(result.current.favoriteFontsComplete).toBe(true);
      await expect(storedNames()).resolves.toEqual(['Arial']);
    });

    it('sets aside an older build\'s payload it cannot read, and fonts can be starred after', async () => {
      window.localStorage.setItem(FAVORITE_FONTS_STORAGE_KEY, '{oops');
      const setErrorMessage = vi.fn();
      const { result } = await renderReadController(vi.fn(), setErrorMessage);
      expect(result.current.favoriteFontsComplete).toBe(false);

      await waitFor(() =>
        expect(window.localStorage.getItem(FAVORITE_FONTS_STORAGE_KEY)).toBeNull(),
      );
      const [record] = await listSetAside();
      await expect(readSetAside(record!.id)).resolves.toMatchObject({
        source: 'favorite-fonts',
        raw: '{oops',
      });

      act(() => result.current.toggleFavoriteFont('Arial'));
      await waitFor(async () => expect(await storedNames()).toEqual(['Arial']));
      expect(setErrorMessage).not.toHaveBeenCalledWith(expect.any(String));
    });

    it('keeps the favorites in the browser, with the imported files of each', async () => {
      for (const font of AVAILABLE_FONTS) {
        useEditorStore.getState().registerAvailableFont(font);
      }
      const { result, unmount } = await renderReadController();
      expect(result.current.favoriteFontNames).toEqual([]);

      act(() => result.current.toggleFavoriteFont('Other'));
      act(() => result.current.toggleFavoriteFont('Arial'));

      expect(result.current.favoriteFontNames).toEqual(['Other', 'Arial']);
      expect(result.current.favoriteFontFiles).toEqual([
        { family: 'Other', sourceName: 'Other.ttf', kind: 'uploaded' },
      ]);
      await waitFor(async () => expect(await storedNames()).toEqual(['Arial', 'Other']));
      unmount();

      // Another visit starts from what was stored.
      const next = await renderReadController();
      expect(next.result.current.favoriteFontNames).toEqual(['Arial', 'Other']);

      act(() => next.result.current.toggleFavoriteFont('Other'));
      await waitFor(async () =>
        expect((await readFavoriteFonts()).fonts).toEqual([{ name: 'Arial', files: [] }]),
      );
    });

    it('shows what another tab starred once a font is starred or unstarred here', async () => {
      const { result } = await renderReadController();
      act(() => result.current.toggleFavoriteFont('Arial'));
      await waitFor(async () => expect(await storedNames()).toEqual(['Arial']));

      // Another tab, which read the same favorites, stars Barlow and unstars Arial.
      await saveFavoriteFont({ name: 'Barlow', files: [] });
      await removeFavoriteFont('Arial');

      act(() => result.current.toggleFavoriteFont('Georgia'));
      await waitFor(() => expect(result.current.favoriteFontNames).toEqual(['Barlow', 'Georgia']));
      await expect(storedNames()).resolves.toEqual(['Barlow', 'Georgia']);

      // Barlow shows as starred here now: unstarring it removes it.
      act(() => result.current.toggleFavoriteFont('Barlow'));
      await waitFor(() => expect(result.current.favoriteFontNames).toEqual(['Georgia']));

      // Georgia was unstarred in the other tab already: unstarring it here changes nothing.
      await removeFavoriteFont('Georgia');
      act(() => result.current.toggleFavoriteFont('Georgia'));
      await waitFor(() => expect(result.current.favoriteFontNames).toEqual([]));
      await expect(storedNames()).resolves.toEqual([]);
    });

    it('says so when a star cannot be stored, and shows the favorites as stored', async () => {
      const setErrorMessage = vi.fn();
      const { result } = await renderReadController(vi.fn(), setErrorMessage);
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      // Arial is stored by another build in a form this one cannot read.
      await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
        store.put({ version: 7 }, 'favorite-font:Arial');
      });

      act(() => result.current.toggleFavoriteFont('Arial'));

      await waitFor(() =>
        expect(setErrorMessage).toHaveBeenCalledWith(
          'The favorite fonts could not be saved in this browser.',
        ),
      );
      await waitFor(() => expect(result.current.favoriteFontNames).toEqual([]));
    });

    it('brings back the imported fonts of the stored favorites when they have been read', async () => {
      const files = [{ family: 'Gone', sourceName: 'Gone.ttf', kind: 'uploaded' as const }];
      await saveFavoriteFont({ name: 'Gone', files });
      const restore = vi
        .spyOn(uploadedFontPersistence, 'restoreUploadedFontsForReferences')
        .mockResolvedValue(new Set());
      const registerAvailableFont = vi.fn();

      await renderReadController(registerAvailableFont);

      await waitFor(() => expect(restore).toHaveBeenCalledTimes(1));
      expect(restore.mock.calls[0][0]).toMatchObject({ references: files, registerAvailableFont });
    });
  });
});
