import { act, renderHook, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument, createRectangleItem, createTextItem } from '../document/documentDefaults';
import type { DocumentFontReference, UploadedFont } from '../document/documentTypes';
import { collectLeafItems } from '../document/sceneGraph';
import { parseFontSourceName, type PersistedUploadedFont } from '../fonts/fontModel';
import { defaultFavoriteLibraryService, type StoredFavorite } from '../persistence/favoriteLibraryService';
import { CANVAS_STORE_NAME, UPLOADED_FONT_STORE_NAME, runTransaction } from '../persistence/indexedDbEditorDatabase';
import { defaultUploadedFontPersistenceService } from '../persistence/uploadedFontPersistenceService';
import { useEditorStore } from '../state/store';
import { makeFileList } from '../../test/clipboard';
import { resetEditorStore } from '../../test/editorStore';
import { failStorage, freshIndexedDbPerTest, quotaExceeded } from '../../test/fakeIndexedDb';
import { putInEditor } from '../../test/renderInspector';
import { useFavoritesUnderTest } from '../../test/editorView';
import { clearError, resetAppStatus, selectAllStorageRead, useAppStatus } from './appStatus';
import { resetFavorites } from './favorites';
import { followFontList, uploadFont } from './fontActions';

const { mockRegisterFontFile, mockRegisterUploadedFontBytes } = vi.hoisted(() => ({
  mockRegisterFontFile: vi.fn(),
  mockRegisterUploadedFontBytes: vi.fn(),
}));

// The browser's FontFace is not there to register a font's bytes with: each
// file is registered as what its name says, as the real loader names it.
vi.mock(import('../fonts/browserFontLoader'), async () => {
  const actual = await vi.importActual<typeof import('../fonts/browserFontLoader')>('../fonts/browserFontLoader');
  return {
    ...actual,
    registerFontFile: mockRegisterFontFile,
    registerUploadedFontBytes: mockRegisterUploadedFontBytes,
  };
});

const rectangle = createRectangleItem({ id: 'favorite-rectangle', x: 180, y: 240 });

/** Reads the favorites as the editor does, with `rectangle` on the canvas and selected. */
function renderController(options: { strict?: boolean } = {}) {
  putInEditor({ nodes: [rectangle], selectedNodeIds: [rectangle.id] });
  return renderHook(() => useFavoritesUnderTest(), options.strict ? { wrapper: StrictMode } : undefined);
}

/** Reads the favorites as the editor does, over the canvas in the store, once they have been read. */
async function renderFavorites() {
  const rendered = renderHook(() => useFavoritesUnderTest());
  await waitFor(() => expect(rendered.result.current.favoritesReady).toBe(true));
  return rendered;
}

function storedFavorite(id: string, overrides: Partial<StoredFavorite> = {}): StoredFavorite {
  return {
    id,
    name: id,
    nodes: [],
    fonts: [],
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
    ...overrides,
  };
}

/** Stores `favorites` in this browser, in this order, as an earlier session left them. */
function storeFavorites(favorites: StoredFavorite[]): Promise<void> {
  return defaultFavoriteLibraryService.save({ put: favorites, order: favorites.map((favorite) => favorite.id) });
}

/** The ids of the favorites stored in this browser, in their stored order. */
async function storedFavoriteIds(): Promise<string[]> {
  const { favorites } = await defaultFavoriteLibraryService.load();
  return favorites.map((favorite) => favorite.id);
}

/** The keys of the `canvas` store that `run` writes. */
async function keysWrittenBy(run: () => Promise<unknown>): Promise<string[]> {
  const put = vi.spyOn(IDBObjectStore.prototype, 'put');
  try {
    await run();
    return put.mock.calls.map(([, key]) => String(key));
  } finally {
    put.mockRestore();
  }
}

/** Stores the imported font `font` in this browser, with one byte to tell it by. */
function storeFont(font: UploadedFont, byte: number): Promise<void> {
  return defaultUploadedFontPersistenceService.save(font, new Uint8Array([byte]).buffer);
}

/** The imported files handed to the browser to register, by name and the byte they were stored with. */
function registeredFiles() {
  return mockRegisterUploadedFontBytes.mock.calls.map(([font]: PersistedUploadedFont[]) => [
    font.sourceName,
    new Uint8Array(font.bytes)[0],
  ]);
}

function reference({ family, sourceName, kind }: UploadedFont): DocumentFontReference {
  return { family, sourceName, kind };
}

function documentNodes() {
  return useEditorStore.getState().editor.document.nodes.flatMap(collectLeafItems);
}

function documentFonts() {
  return useEditorStore.getState().editor.document.fonts;
}

function availableFonts() {
  return useEditorStore.getState().editor.session.availableFonts;
}

/** Empties the canvas, as Canvas > New does. */
function startNewCanvas() {
  act(() => useEditorStore.getState().loadDocument(createDefaultProjectDocument()));
}

describe('favorites', () => {
  beforeEach(() => resetFavorites());
  freshIndexedDbPerTest();

  afterEach(() => {
    vi.restoreAllMocks();
    resetAppStatus();
  });

  it('lists what it set aside before the favorites count as read, under StrictMode too', async () => {
    // StrictMode's first mount reads, and sets this aside, then is cancelled:
    // the mount that is kept finds nothing left to set aside.
    await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
      store.put({ version: 1, id: 'broken' }, 'favorite:broken');
    });
    // Startup listed what was set aside before the favorites were read.
    resetAppStatus({ setAside: [] });
    const { result } = renderController({ strict: true });

    await waitFor(() => expect(result.current.favoritesReady).toBe(true));

    // Read once they count as read: uploaded fonts are pruned only when this is true.
    expect(useAppStatus.getState().setAside).toEqual([
      expect.objectContaining({ source: 'favorite-record' }),
    ]);
    expect(selectAllStorageRead(useAppStatus.getState())).toBe(false);
  });

  it("says so on screen when an older build's payload it cannot read cannot be set aside", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.localStorage.setItem('billboard-builder:favorites:v1', '{oops');
    failStorage('put', { key: 'unreadable:' });
    renderController();

    await waitFor(() =>
      expect(useAppStatus.getState().errorMessage).toBe(
        'Favorites that could not be read could not be set aside: Quota exceeded.',
      ),
    );
    expect(window.localStorage.getItem('billboard-builder:favorites:v1')).toBe('{oops');
    window.localStorage.clear();
  });

  it('refuses changes after the favorites failed to load, and keeps saying so', async () => {
    failStorage('getAllKeys', { key: 'favorite:', error: quotaExceeded() });
    const save = vi.spyOn(defaultFavoriteLibraryService, 'save');
    const { result } = renderController();
    await waitFor(() => expect(result.current.favoritesReady).toBe(true));
    const loadError = 'Failed to load favorites library: Quota exceeded.';
    expect(useAppStatus.getState().errorMessage).toBe(loadError);
    // Dismissed: the refused change says it again.
    clearError();

    let saved = true;
    await act(async () => {
      saved = await result.current.saveSelectionAsFavorite();
    });

    // A one-item order written now would replace the stored one, never read.
    expect(saved).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(useAppStatus.getState().errorMessage).toBe(loadError);
    expect(result.current.favorites).toEqual([]);
  });

  describe('saved, inserted and reordered, in storage', () => {
    beforeEach(() => {
      resetEditorStore();
      resetAppStatus({ setAside: [] });
    });

    afterEach(() => {
      resetEditorStore();
    });

    it('saves a selected node as a favorite and inserts it with cumulative offsets', async () => {
      // A favorite an earlier session stored, which the save must not write again.
      await storeFavorites([storedFavorite('earlier')]);
      resetEditorStore({
        document: { ...createDefaultProjectDocument(), nodes: [rectangle] },
        session: { selectedNodeIds: [rectangle.id] },
      });
      const { result } = await renderFavorites();
      expect(result.current.favorites.map((favorite) => favorite.id)).toEqual(['earlier']);

      let wasSaved = false;
      const written = await keysWrittenBy(() =>
        act(async () => {
          wasSaved = await result.current.saveSelectionAsFavorite();
        }),
      );

      expect(wasSaved).toBe(true);
      expect(result.current.favorites).toEqual([
        expect.objectContaining({ id: 'earlier' }),
        expect.objectContaining({
          name: 'Rectangle favorite',
          nodes: [expect.objectContaining({ id: rectangle.id })],
        }),
      ]);
      const savedFavoriteId = result.current.favorites[1]!.id;
      // Stored in this browser, as shown: the new favorite's record and the
      // order, and nothing of the earlier one's (B65).
      expect(await storedFavoriteIds()).toEqual(['earlier', savedFavoriteId]);
      expect(written.sort()).toEqual(['favorite-order', `favorite:${savedFavoriteId}`]);

      await act(async () => {
        await result.current.insertFavorite(savedFavoriteId);
        await result.current.insertFavorite(savedFavoriteId);
      });

      const rectangles = documentNodes().filter((item) => item.kind === 'rectangle');
      expect(rectangles.map((item) => item.x)).toEqual([180, 204, 228]);
    });

    it('saves no favorite when nothing is selected', async () => {
      const { result } = await renderFavorites();

      await expect(result.current.saveSelectionAsFavorite()).resolves.toBe(false);
      expect(result.current.favorites).toEqual([]);
      expect(await storedFavoriteIds()).toEqual([]);
    });

    it('says why, and stores and shows nothing, when the favorite cannot be stored', async () => {
      resetEditorStore({
        document: { ...createDefaultProjectDocument(), nodes: [rectangle] },
        session: { selectedNodeIds: [rectangle.id] },
      });
      const { result } = await renderFavorites();
      const put = IDBObjectStore.prototype.put;
      // A browser's DOMException is an Error; jsdom's is not, so the failure
      // is thrown as an Error with the browser's name for it.
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
        this: IDBObjectStore,
        value: unknown,
        key?: IDBValidKey,
      ) {
        if (String(key).startsWith('favorite')) {
          throw Object.assign(new Error('Quota exceeded.'), { name: 'QuotaExceededError' });
        }
        return put.call(this, value, key);
      });

      let wasSaved = true;
      await act(async () => {
        wasSaved = await result.current.saveSelectionAsFavorite();
      });
      vi.restoreAllMocks();

      expect(wasSaved).toBe(false);
      expect(result.current.favorites).toEqual([]);
      expect(useAppStatus.getState().errorMessage).toBe('Failed to save favorite: Quota exceeded.');
      expect(await storedFavoriteIds()).toEqual([]);
    });

    it('reorders favorites and stores the new order, and only the order', async () => {
      await storeFavorites([storedFavorite('fav-a'), storedFavorite('fav-b')]);
      const { result } = await renderFavorites();
      expect(result.current.favorites).toHaveLength(2);

      const written = await keysWrittenBy(() =>
        act(async () => {
          await result.current.reorderFavorite('fav-b', 'fav-a');
        }),
      );

      expect(result.current.favorites.map((favorite) => favorite.id)).toEqual(['fav-b', 'fav-a']);
      expect(written).toEqual(['favorite-order']);
      expect(await storedFavoriteIds()).toEqual(['fav-b', 'fav-a']);
    });

    it('moves the favorite the user moved when a reorder starts before the one before it is shown', async () => {
      await storeFavorites([storedFavorite('fav-a'), storedFavorite('fav-b'), storedFavorite('fav-c')]);
      const { result } = await renderFavorites();
      expect(result.current.favorites).toHaveLength(3);
      // The first write is held until the test lets it go: IndexedDB has no
      // way to keep a write open, so the real save is called late.
      const realSave = defaultFavoriteLibraryService.save;
      let finishFirstWrite = () => {};
      const firstWriteMayGo = new Promise<void>((resolve) => (finishFirstWrite = resolve));
      const save = vi.spyOn(defaultFavoriteLibraryService, 'save').mockImplementationOnce(async (change) => {
        await firstWriteMayGo;
        await realSave(change);
      });

      // Both gestures are made on the list as shown, a, b, c: c to the top,
      // then, before that is stored and shown, a to the end.
      let reorders: Promise<boolean[]> = Promise.resolve([]);
      act(() => {
        reorders = Promise.all([
          result.current.reorderFavorite('fav-c', 'fav-a'),
          result.current.reorderFavorite('fav-a', null),
        ]);
      });
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      expect(result.current.favorites.map((favorite) => favorite.id)).toEqual(['fav-a', 'fav-b', 'fav-c']);
      await act(async () => {
        finishFirstWrite();
        await reorders;
      });

      expect(result.current.favorites.map((favorite) => favorite.id)).toEqual(['fav-c', 'fav-b', 'fav-a']);
      expect(save.mock.calls).toEqual([
        [{ order: ['fav-c', 'fav-a', 'fav-b'] }],
        [{ order: ['fav-c', 'fav-b', 'fav-a'] }],
      ]);
      expect(await storedFavoriteIds()).toEqual(['fav-c', 'fav-b', 'fav-a']);
    });

    it('stores nothing for a reorder that leaves the order as it is', async () => {
      await storeFavorites([storedFavorite('fav-a')]);
      const { result } = await renderFavorites();
      expect(result.current.favorites).toHaveLength(1);

      const written = await keysWrittenBy(() =>
        act(async () => {
          await result.current.reorderFavorite('fav-a', 'fav-a');
          await result.current.reorderFavorite('fav-a', null);
        }),
      );

      expect(written).toEqual([]);
    });
  });

  describe('inserted with imported fonts', () => {
    const posterSans: UploadedFont = {
      family: 'Poster Sans',
      sourceName: 'PosterSans-Regular.ttf',
      weight: '400',
      style: 'normal',
      kind: 'uploaded',
    };
    const boldFont: UploadedFont = {
      family: 'Persist Probe',
      sourceName: 'PersistProbe-Bold.otf',
      weight: '700',
      style: 'normal',
      kind: 'uploaded',
    };
    const regularFont: UploadedFont = { ...boldFont, sourceName: 'PersistProbe-Regular.otf', weight: '400' };
    // The font list also has the Bold file as an entry of its own.
    const boldEntry: UploadedFont = { ...boldFont, family: 'Persist Probe Bold', weight: '400' };
    let stopFollowingFontList = () => {};

    beforeEach(() => {
      resetEditorStore();
      resetAppStatus({ setAside: [] });
      // The session's font list is the registry's, as startup leaves it.
      stopFollowingFontList = followFontList();
      mockRegisterFontFile.mockReset().mockImplementation(async (file: File) => ({
        ...parseFontSourceName(file.name),
        kind: 'uploaded',
      }));
      mockRegisterUploadedFontBytes.mockReset().mockImplementation(
        async ({ family, sourceName, weight, style, kind }: PersistedUploadedFont) => ({
          family,
          sourceName,
          weight,
          style,
          kind,
        }),
      );
    });

    afterEach(() => {
      stopFollowingFontList();
      resetEditorStore();
    });

    /** Selects one text in `family`, on a canvas that references `fonts`. */
    function selectTextIn(family: string, fonts: DocumentFontReference[]) {
      act(() => {
        useEditorStore.getState().loadDocument({
          ...createDefaultProjectDocument(),
          fonts,
          nodes: [createTextItem({ id: 'favorite-text', fontFamily: family })],
        });
        useEditorStore.getState().selectSingleNode('favorite-text');
      });
    }

    function textsIn(family: string) {
      return documentNodes().filter((item) => item.kind === 'text' && item.fontFamily === family);
    }

    it('merges stored font references when inserting a text favorite into a reset document', async () => {
      await storeFont(posterSans, 1);
      const { result } = await renderFavorites();
      selectTextIn('Poster Sans', [reference(posterSans)]);
      await act(async () => {
        await result.current.saveSelectionAsFavorite();
      });
      startNewCanvas();
      expect(documentFonts()).toEqual([]);

      await act(async () => {
        await result.current.insertFavorite(result.current.favorites[0]!.id);
      });

      expect(documentFonts()).toContainEqual(reference(posterSans));
      expect(textsIn('Poster Sans')).toHaveLength(1);
    });

    it('restores missing uploaded fonts before inserting a favorite', async () => {
      await storeFavorites([
        storedFavorite('persisted-favorite', {
          nodes: [createTextItem({ id: 'favorite-text', fontFamily: 'Poster Sans' })],
          fonts: [reference(posterSans)],
        }),
      ]);
      await storeFont(posterSans, 9);
      const { result } = await renderFavorites();
      expect(result.current.favorites).toHaveLength(1);

      await act(async () => {
        await result.current.insertFavorite('persisted-favorite');
      });

      // Read from this browser's store, and registered.
      expect(registeredFiles()).toEqual([['PosterSans-Regular.ttf', 9]]);
      expect(availableFonts()).toContainEqual(posterSans);
      expect(textsIn('Poster Sans')).toHaveLength(1);
      expect(documentFonts()).toEqual([reference(posterSans)]);
    });

    it('saves a favorite with every file of its family and restores them all on insert', async () => {
      await storeFont(boldFont, 7);
      await storeFont(regularFont, 4);
      const { result } = await renderFavorites();
      selectTextIn('Persist Probe', [reference(boldFont), reference(regularFont)]);

      await act(async () => {
        await result.current.saveSelectionAsFavorite();
      });
      startNewCanvas();
      const favorite = result.current.favorites[0]!;
      expect(favorite.fonts).toEqual([reference(boldFont), reference(regularFont)]);
      expect(documentFonts()).toEqual([]);

      await act(async () => {
        await result.current.insertFavorite(favorite.id);
      });

      expect(registeredFiles()).toEqual([
        ['PersistProbe-Bold.otf', 7],
        ['PersistProbe-Regular.otf', 4],
      ]);
      expect(availableFonts()).toEqual([boldFont, boldEntry, regularFont]);
      expect(documentFonts()).toEqual([reference(boldFont), reference(regularFont)]);
    });

    it('references the files uploaded this session when inserting a favorite saved with only one of them', async () => {
      await storeFavorites([
        storedFavorite('regular-only-favorite', {
          nodes: [createTextItem({ id: 'favorite-text', fontFamily: 'Persist Probe' })],
          fonts: [reference(regularFont)],
        }),
      ]);
      await storeFont(regularFont, 4);
      const { result } = await renderFavorites();
      expect(result.current.favorites).toHaveLength(1);
      await act(async () => {
        await uploadFont(makeFileList(new File(['font'], 'PersistProbe-Bold.otf', { type: 'font/otf' })));
      });

      await act(async () => {
        await result.current.insertFavorite('regular-only-favorite');
      });

      expect(documentFonts()).toEqual([reference(regularFont), reference(boldFont)]);
    });

    it('inserts a favorite whose imported fonts cannot be restored, and says the fonts are missing', async () => {
      await storeFavorites([
        storedFavorite('poster-favorite', {
          nodes: [createTextItem({ id: 'favorite-text', fontFamily: 'Poster Sans' })],
          fonts: [reference(posterSans)],
        }),
      ]);
      const { result } = await renderFavorites();
      expect(result.current.favorites).toHaveLength(1);
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      // The store of imported fonts cannot be read.
      const get = IDBObjectStore.prototype.get;
      vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, query: IDBValidKey | IDBKeyRange) {
        if (this.name === UPLOADED_FONT_STORE_NAME) {
          throw Object.assign(new Error('No such object store.'), { name: 'NotFoundError' });
        }
        return get.call(this, query);
      });

      await act(async () => {
        await result.current.insertFavorite('poster-favorite');
      });

      const inserted = documentNodes();
      expect(inserted).toEqual([expect.objectContaining({ kind: 'text', fontFamily: 'Poster Sans' })]);
      expect(useEditorStore.getState().editor.session.selectedNodeIds).toEqual([inserted[0]!.id]);
      expect(useAppStatus.getState().errorMessage).toBe('The imported fonts of this favorite could not be loaded.');
    });
  });
});
