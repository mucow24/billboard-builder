import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { refreshSetAside, resetAppStatus, selectAutosaveIndicator, useAppStatus } from '../editor/actions/appStatus';
import { loadDocumentLibrarySession } from '../editor/actions/documentLibrarySession';
import { useEditorUnderTest } from '../test/editorView';
import { useEditorStartup } from './useEditorStartup';
import { createTextItem } from '../editor/document/documentDefaults';
import { collectLeafItems } from '../editor/document/sceneGraph';
import { loadBundledFonts } from '../editor/fonts/browserFontLoader';
import { FAVORITE_FONTS_STORAGE_KEY } from '../editor/persistence/favoriteFontsService';
import type { CanvasPersistenceService } from '../editor/persistence/canvasPersistenceService';
import type { defaultFavoriteLibraryService, StoredFavorite } from '../editor/persistence/favoriteLibraryService';
import { CANVAS_STORE_NAME, runTransaction } from '../editor/persistence/indexedDbEditorDatabase';
import {
  listSetAside,
  putSetAsideRecord,
  readSetAside,
  type SetAsideSummary,
} from '../editor/persistence/setAsideStore';
import type { UploadedFontPersistenceService } from '../editor/persistence/uploadedFontPersistenceService';
import { clearDocumentLibrary } from '../test/documentLibrary';
import { resetEditorStore } from '../test/editorStore';
import { freshIndexedDbPerTest } from '../test/fakeIndexedDb';
import { resetFavorites } from '../editor/actions/favorites';

// What the editor does when something stored could not be read: it never
// autosaves over a working copy that may still be stored, prunes no stored
// font that what could not be read may use, and still inserts a favorite
// whose fonts cannot be restored.

const { mockCanvasPersistenceService, mockFavoriteLibraryService, mockUploadedFontPersistenceService } =
  vi.hoisted(() => ({
    mockCanvasPersistenceService: {
      load: vi.fn(),
      save: vi.fn(),
      loadDocumentId: vi.fn(),
    },
    mockFavoriteLibraryService: {
      load: vi.fn(),
      save: vi.fn(),
      setAside: vi.fn(),
    },
    mockUploadedFontPersistenceService: {
      loadByReferences: vi.fn(),
      pruneUnreferenced: vi.fn(),
      save: vi.fn(),
    },
  }));

vi.mock(import('../editor/persistence/canvasPersistenceService'), () => ({
  defaultCanvasPersistenceService: mockCanvasPersistenceService as unknown as CanvasPersistenceService,
}));

vi.mock(import('../editor/persistence/favoriteLibraryService'), () => ({
  defaultFavoriteLibraryService: mockFavoriteLibraryService as unknown as typeof defaultFavoriteLibraryService,
}));

vi.mock(import('../editor/persistence/uploadedFontPersistenceService'), async () => {
  const actual =
    await vi.importActual<typeof import('../editor/persistence/uploadedFontPersistenceService')>(
      '../editor/persistence/uploadedFontPersistenceService',
    );
  return {
    ...actual,
    defaultUploadedFontPersistenceService:
      mockUploadedFontPersistenceService as unknown as UploadedFontPersistenceService,
  };
});

vi.mock(import('../editor/fonts/browserFontLoader'), async () => {
  const actual = await vi.importActual<typeof import('../editor/fonts/browserFontLoader')>('../editor/fonts/browserFontLoader');
  return {
    ...actual,
    loadBundledFonts: vi.fn(() => ({ first: Promise.resolve(), all: Promise.resolve([]) })),
  };
});

const getRendererHandle = () => null;

const posterSans = { family: 'Poster Sans', sourceName: 'PosterSans-Regular.ttf', kind: 'uploaded' as const };

const favoriteInPosterSans: StoredFavorite = {
  id: 'poster-favorite',
  name: 'Poster favorite',
  nodes: [createTextItem({ id: 'favorite-text', fontFamily: 'Poster Sans' })],
  fonts: [posterSans],
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
};

const setAsideFavorites: SetAsideSummary = {
  id: 'set-aside-1',
  source: 'favorites',
  at: '2026-12-03T10:00:00.000Z',
  reason: 'Unexpected token',
  documentId: null,
};

/** Lets timers and storage calls that are due run: well past the 150 ms autosave delay. */
async function waitPastAutosave() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
}

/** The controller as the app mounts it, once startup has read what is stored. */
async function renderControllerAfterStartup() {
  const startup = renderHook(() => useEditorStartup());
  await waitFor(() => expect(startup.result.current.fontsReady).toBe(true));
  const controller = renderHook(() => useEditorUnderTest({ fontsReady: true, getRendererHandle }));
  // The favorite fonts are read in the background.
  await waitFor(() => expect(controller.result.current.state.favoriteFontNames).not.toBeNull());
  return controller;
}

describe('useEditorServices with storage that cannot be read', () => {
  beforeEach(() => resetFavorites());
  // The favorite fonts, and what is set aside, are read from it.
  freshIndexedDbPerTest();

  beforeEach(async () => {
    await clearDocumentLibrary();
    resetEditorStore();
    // As startup leaves it when everything stored could be read.
    resetAppStatus({ setAside: [] });
    window.localStorage.clear();
    mockCanvasPersistenceService.load.mockReset().mockResolvedValue(null);
    mockCanvasPersistenceService.save.mockReset().mockResolvedValue(undefined);
    mockCanvasPersistenceService.loadDocumentId.mockReset().mockResolvedValue(null);
    mockFavoriteLibraryService.load.mockReset().mockResolvedValue({ favorites: [], skipped: 0, unreadable: [] });
    mockFavoriteLibraryService.save.mockReset().mockResolvedValue(undefined);
    mockFavoriteLibraryService.setAside.mockReset().mockResolvedValue(undefined);
    mockUploadedFontPersistenceService.loadByReferences.mockReset().mockResolvedValue([]);
    mockUploadedFontPersistenceService.pruneUnreferenced.mockReset().mockResolvedValue(undefined);
    mockUploadedFontPersistenceService.save.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('inserts a favorite whose imported fonts cannot be restored, and says the fonts are missing', async () => {
    mockFavoriteLibraryService.load.mockResolvedValue({ favorites: [favoriteInPosterSans], skipped: 0, unreadable: [] });
    mockUploadedFontPersistenceService.loadByReferences.mockRejectedValue(
      new DOMException('No such object store.', 'NotFoundError'),
    );
    const { result } = renderHook(() => useEditorUnderTest({ fontsReady: true, getRendererHandle }));
    await waitFor(() => expect(result.current.state.favorites).toHaveLength(1));

    await act(async () => {
      await result.current.actions.insertFavorite('poster-favorite');
    });

    const inserted = result.current.state.document.nodes.flatMap(collectLeafItems);
    expect(inserted).toEqual([expect.objectContaining({ kind: 'text', fontFamily: 'Poster Sans' })]);
    expect(result.current.state.selectedNodeIds).toEqual([inserted[0]!.id]);
    expect(result.current.state.errorMessage).toBe(
      'The imported fonts of this favorite could not be loaded.',
    );
  });

  describe('pruning stored fonts', () => {
    beforeEach(async () => {
      // Startup has read the library: only what could not be read holds the prune back.
      await loadDocumentLibrarySession({ hasWorkingCopy: false });
    });

    it('prunes when everything stored could be read', async () => {
      renderHook(() => useEditorUnderTest({ fontsReady: true, getRendererHandle }));

      await waitFor(() =>
        expect(mockUploadedFontPersistenceService.pruneUnreferenced).toHaveBeenCalledOnce(),
      );
    });

    it('prunes nothing while anything is set aside', async () => {
      resetAppStatus({ setAside: [setAsideFavorites] });
      renderHook(() => useEditorUnderTest({ fontsReady: true, getRendererHandle }));
      await waitPastAutosave();

      expect(mockUploadedFontPersistenceService.pruneUnreferenced).not.toHaveBeenCalled();
    });

    it('prunes nothing before it is known what is set aside', async () => {
      resetAppStatus();
      renderHook(() => useEditorUnderTest({ fontsReady: true, getRendererHandle }));
      await waitPastAutosave();

      expect(mockUploadedFontPersistenceService.pruneUnreferenced).not.toHaveBeenCalled();
    });

    it('prunes nothing when an older build\'s favorites cannot be read, and sets them aside', async () => {
      const unreadable = { source: 'favorites', raw: '{oops', reason: 'Unexpected token' };
      mockFavoriteLibraryService.load.mockResolvedValue({ favorites: [], skipped: 0, unreadable: [unreadable] });
      renderHook(() => useEditorUnderTest({ fontsReady: true, getRendererHandle }));
      await waitPastAutosave();

      expect(mockFavoriteLibraryService.setAside).toHaveBeenCalledWith(unreadable);
      expect(mockUploadedFontPersistenceService.pruneUnreferenced).not.toHaveBeenCalled();
    });

    it('prunes nothing when a stored favorite cannot be read, and lists it as set aside', async () => {
      // The service has set it aside while reading the favorites.
      await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
        putSetAsideRecord(store, {
          source: 'favorite-record',
          raw: { version: 1 },
          documentId: null,
          reason: 'Required',
        });
      });
      mockFavoriteLibraryService.load.mockResolvedValue({ favorites: [], skipped: 1, unreadable: [] });
      renderHook(() => useEditorUnderTest({ fontsReady: true, getRendererHandle }));
      await waitPastAutosave();

      expect(mockUploadedFontPersistenceService.pruneUnreferenced).not.toHaveBeenCalled();
      expect(useAppStatus.getState().setAside).toEqual([
        expect.objectContaining({ source: 'favorite-record' }),
      ]);
    });

    it('prunes nothing when an older build\'s favorite fonts cannot be read, and sets them aside', async () => {
      window.localStorage.setItem(FAVORITE_FONTS_STORAGE_KEY, '{oops');
      renderHook(() => useEditorUnderTest({ fontsReady: true, getRendererHandle }));
      await waitPastAutosave();

      expect(mockUploadedFontPersistenceService.pruneUnreferenced).not.toHaveBeenCalled();
      // Set aside, never deleted.
      expect(window.localStorage.getItem(FAVORITE_FONTS_STORAGE_KEY)).toBeNull();
      const setAside = await listSetAside();
      expect(setAside).toEqual([expect.objectContaining({ source: 'favorite-fonts' })]);
      await expect(readSetAside(setAside[0].id)).resolves.toMatchObject({ raw: '{oops' });
    });

    it('prunes nothing when a stored favorite font cannot be read, and sets it aside', async () => {
      await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
        store.put({ version: 7 }, 'favorite-font:Poster Sans');
      });
      renderHook(() => useEditorUnderTest({ fontsReady: true, getRendererHandle }));
      await waitPastAutosave();

      expect(mockUploadedFontPersistenceService.pruneUnreferenced).not.toHaveBeenCalled();
      expect(useAppStatus.getState().setAside).toEqual([
        expect.objectContaining({ source: 'favorite-font-record' }),
      ]);
    });

    it('does not start pruning later in the session, once what was set aside is gone', async () => {
      resetAppStatus({ setAside: [setAsideFavorites] });
      renderHook(() => useEditorUnderTest({ fontsReady: true, getRendererHandle }));
      await waitPastAutosave();

      act(() => resetAppStatus({ setAside: [] }));
      await waitPastAutosave();

      expect(mockUploadedFontPersistenceService.pruneUnreferenced).not.toHaveBeenCalled();
    });
  });

  it('autosaves nothing and prunes nothing when storage fails to read the saved canvas', async () => {
    resetAppStatus();
    mockCanvasPersistenceService.load.mockRejectedValue(new DOMException('Gone.', 'UnknownError'));
    const { result } = await renderControllerAfterStartup();

    act(() => result.current.actions.dispatch({ type: 'set_canvas_name', name: 'Edited' }));
    await waitPastAutosave();
    window.dispatchEvent(new Event('pagehide'));

    expect(mockCanvasPersistenceService.save).not.toHaveBeenCalled();
    expect(mockUploadedFontPersistenceService.pruneUnreferenced).not.toHaveBeenCalled();
  });

  it('starts with the error shown and autosaves nothing when startup fails before the canvas is in', async () => {
    resetAppStatus();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(loadBundledFonts).mockImplementationOnce(() => {
      throw new Error('fonts broke');
    });
    const startup = renderHook(() => useEditorStartup());
    await waitFor(() =>
      expect(startup.result.current).toEqual({ canvasReady: true, fontsReady: true, otherTabOpen: false }),
    );
    expect(useAppStatus.getState().errorMessage).toBe('The editor did not start cleanly: fonts broke');
    const { result } = renderHook(() => useEditorUnderTest({ fontsReady: true, getRendererHandle }));

    act(() => result.current.actions.dispatch({ type: 'set_canvas_name', name: 'Edited' }));
    await waitPastAutosave();

    expect(mockCanvasPersistenceService.save).not.toHaveBeenCalled();
    expect(result.current.state.errorMessage).toBe('The editor did not start cleanly: fonts broke');
  });

  describe('with a working copy set aside', () => {
    function setWorkingCopyAside() {
      return runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
        const summary = putSetAsideRecord(store, {
          source: 'working-copy',
          raw: '{oops',
          documentId: 'document-1',
          reason: 'Unexpected token',
        });
        return () => summary;
      });
    }

    it('autosaves while one set aside in an earlier session is kept', async () => {
      const record = await setWorkingCopyAside();
      await refreshSetAside();
      const { result } = renderHook(() => useEditorUnderTest({ fontsReady: true, getRendererHandle }));
      expect(result.current.state.setAsideRecords).toEqual([record]);
      expect(result.current.state.autosaveHeldBy).toBeNull();

      act(() => result.current.actions.dispatch({ type: 'set_canvas_name', name: 'Edited' }));
      await waitPastAutosave();

      expect(mockCanvasPersistenceService.save).toHaveBeenCalled();
      expect(selectAutosaveIndicator(useAppStatus.getState())).toBe('stored');
    });

    it('autosaves nothing in the session that set it aside until it is discarded, then lists it no more', async () => {
      resetAppStatus();
      let record: SetAsideSummary | null = null;
      // Startup reads the saved canvas, finds it unreadable, and sets it aside.
      mockCanvasPersistenceService.load.mockImplementation(
        async (onSetAside: (setAside: SetAsideSummary) => void) => {
          record = await setWorkingCopyAside();
          onSetAside(record);
          return null;
        },
      );
      const { result } = await renderControllerAfterStartup();
      expect(result.current.state.setAsideRecords).toEqual([record]);
      expect(result.current.state.autosaveHeldBy).toBe(record!.id);
      expect(selectAutosaveIndicator(useAppStatus.getState())).toBe('off');

      act(() => result.current.actions.dispatch({ type: 'set_canvas_name', name: 'Edited' }));
      await waitPastAutosave();
      expect(mockCanvasPersistenceService.save).not.toHaveBeenCalled();

      await act(async () => {
        await result.current.actions.discardSetAside(record!.id);
      });

      expect(result.current.state.setAsideRecords).toEqual([]);
      await waitFor(() => expect(mockCanvasPersistenceService.save).toHaveBeenCalled());
    });
  });
});
