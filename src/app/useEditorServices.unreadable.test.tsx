import { act, renderHook, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  discardSetAsideRecord,
  refreshSetAside,
  resetAppStatus,
  selectAutosaveHeldBy,
  selectAutosaveIndicator,
  useAppStatus,
} from '../editor/actions/appStatus';
import { loadDocumentLibrarySession } from '../editor/actions/documentLibrarySession';
import { resetFavorites } from '../editor/actions/favorites';
import { followFontList } from '../editor/actions/fontActions';
import { createDefaultProjectDocument } from '../editor/document/documentDefaults';
import type { UploadedFont } from '../editor/document/documentTypes';
import { loadBundledFonts } from '../editor/fonts/browserFontLoader';
import { defaultCanvasPersistenceService } from '../editor/persistence/canvasPersistenceService';
import { FAVORITE_FONTS_STORAGE_KEY } from '../editor/persistence/favoriteFontsService';
import { IndexedDbCanvasStore, readStoredWorkingCopy } from '../editor/persistence/indexedDbCanvasStore';
import { CANVAS_STORE_NAME, runTransaction } from '../editor/persistence/indexedDbEditorDatabase';
import {
  listSetAside,
  putSetAsideRecord,
  readSetAside,
  type SetAsideSummary,
} from '../editor/persistence/setAsideStore';
import {
  defaultUploadedFontPersistenceService,
  IndexedDbUploadedFontStore,
  toUploadedFontPersistenceKey,
} from '../editor/persistence/uploadedFontPersistenceService';
import { useEditorStore } from '../editor/state/store';
import { clearDocumentLibrary } from '../test/documentLibrary';
import { resetEditorStore } from '../test/editorStore';
import { freshIndexedDbPerTest } from '../test/fakeIndexedDb';
import { useEditorServices } from './useEditorServices';
import { useEditorStartup } from './useEditorStartup';

// What the editor does when something stored could not be read: it never
// autosaves over a working copy that may still be stored, and prunes no stored
// font that what could not be read may use. (A favorite whose fonts cannot be
// restored is inserted all the same: favorites.test.tsx.)

vi.mock(import('../editor/fonts/browserFontLoader'), async () => {
  const actual = await vi.importActual<typeof import('../editor/fonts/browserFontLoader')>('../editor/fonts/browserFontLoader');
  return {
    ...actual,
    loadBundledFonts: vi.fn(() => ({ first: Promise.resolve(), all: Promise.resolve([]) })),
  };
});

const getRendererHandle = () => null;

const setAsideFavorites: SetAsideSummary = {
  id: 'set-aside-1',
  source: 'favorites',
  at: '2026-12-03T10:00:00.000Z',
  reason: 'Unexpected token',
  documentId: null,
};

const orphan: UploadedFont = {
  family: 'Orphan',
  sourceName: 'Orphan-Regular.ttf',
  weight: '400',
  style: 'normal',
  kind: 'uploaded',
};
const orphanKey = toUploadedFontPersistenceKey(orphan);

/** Stores a font no canvas, document or favorite uses, as an earlier session did: a prune deletes it. */
function storeOrphanFont(): Promise<void> {
  return new IndexedDbUploadedFontStore().write(orphanKey, { ...orphan, kind: 'uploaded', bytes: new ArrayBuffer(1) });
}

/** The keys of the imported fonts stored in this browser. */
function storedFontKeys(): Promise<string[]> {
  return new IndexedDbUploadedFontStore().keys();
}

/** Lets timers and storage calls that are due run: well past the 150 ms autosave delay. */
async function waitPastAutosave() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
}

/** The services as the editor runs them, with the session's font list followed as startup follows it. */
function renderServices() {
  return renderHook(() => {
    useEffect(() => followFontList(), []);
    useEditorServices({ fontsReady: true, getRendererHandle });
  });
}

/** The services as the app mounts them, once startup has read what is stored. */
async function renderServicesAfterStartup() {
  const startup = renderHook(() => useEditorStartup());
  await waitFor(() => expect(startup.result.current.fontsReady).toBe(true));
  return renderServices();
}

function renameCanvas(name: string) {
  act(() => useEditorStore.getState().dispatch({ type: 'set_canvas_name', name }));
}

/** The name of the working copy stored in this browser, or null when none is. */
async function storedWorkingCopyName(): Promise<string | null> {
  const stored = await readStoredWorkingCopy();
  return typeof stored === 'string' ? (JSON.parse(stored) as { name: string }).name : null;
}

describe('useEditorServices with storage that cannot be read', () => {
  beforeEach(() => resetFavorites());
  // The favorite fonts, and what is set aside, are read from it.
  freshIndexedDbPerTest();

  beforeEach(async () => {
    await clearDocumentLibrary();
    // A font saved by an earlier test is not one of this session's.
    await defaultUploadedFontPersistenceService.clear();
    resetEditorStore();
    // As startup leaves it when everything stored could be read.
    resetAppStatus({ setAside: [] });
    window.localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('pruning stored fonts', () => {
    beforeEach(async () => {
      // Startup has read the library: only what could not be read holds the prune back.
      await loadDocumentLibrarySession({ hasWorkingCopy: false });
      await storeOrphanFont();
    });

    it('prunes when everything stored could be read', async () => {
      renderServices();

      await waitFor(async () => expect(await storedFontKeys()).toEqual([]));
    });

    it('prunes nothing while anything is set aside', async () => {
      resetAppStatus({ setAside: [setAsideFavorites] });
      renderServices();
      await waitPastAutosave();

      expect(await storedFontKeys()).toEqual([orphanKey]);
    });

    it('prunes nothing before it is known what is set aside', async () => {
      resetAppStatus();
      renderServices();
      await waitPastAutosave();

      expect(await storedFontKeys()).toEqual([orphanKey]);
    });

    it('prunes nothing when an older build\'s favorites cannot be read, and sets them aside', async () => {
      window.localStorage.setItem('billboard-builder:favorites:v1', '{oops');
      renderServices();
      await waitPastAutosave();

      expect(await storedFontKeys()).toEqual([orphanKey]);
      // Set aside, never deleted.
      const setAside = await listSetAside();
      expect(setAside).toEqual([expect.objectContaining({ source: 'favorites' })]);
      await expect(readSetAside(setAside[0].id)).resolves.toMatchObject({ raw: '{oops' });
    });

    it('prunes nothing when a stored favorite cannot be read, and lists it as set aside', async () => {
      await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
        store.put({ version: 1, id: 'broken' }, 'favorite:broken');
      });
      renderServices();
      await waitPastAutosave();

      expect(await storedFontKeys()).toEqual([orphanKey]);
      expect(useAppStatus.getState().setAside).toEqual([
        expect.objectContaining({ source: 'favorite-record' }),
      ]);
    });

    it('prunes nothing when an older build\'s favorite fonts cannot be read, and sets them aside', async () => {
      window.localStorage.setItem(FAVORITE_FONTS_STORAGE_KEY, '{oops');
      renderServices();
      await waitPastAutosave();

      expect(await storedFontKeys()).toEqual([orphanKey]);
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
      renderServices();
      await waitPastAutosave();

      expect(await storedFontKeys()).toEqual([orphanKey]);
      expect(useAppStatus.getState().setAside).toEqual([
        expect.objectContaining({ source: 'favorite-font-record' }),
      ]);
    });

    it('does not start pruning later in the session, once what was set aside is gone', async () => {
      resetAppStatus({ setAside: [setAsideFavorites] });
      renderServices();
      await waitPastAutosave();

      act(() => resetAppStatus({ setAside: [] }));
      await waitPastAutosave();

      expect(await storedFontKeys()).toEqual([orphanKey]);
    });
  });

  it('autosaves nothing and prunes nothing when storage fails to read the saved canvas', async () => {
    resetAppStatus();
    await defaultCanvasPersistenceService.save({ ...createDefaultProjectDocument(), name: 'Stored' }, 'document-1');
    await storeOrphanFont();
    // Reading the saved canvas fails, as on a disk that cannot be read.
    // (A browser's DOMException is an Error; jsdom's is not.)
    const get = IDBObjectStore.prototype.get;
    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, query: IDBValidKey | IDBKeyRange) {
      if (query === 'current') {
        throw Object.assign(new Error('Gone.'), { name: 'UnknownError' });
      }
      return get.call(this, query);
    });
    await renderServicesAfterStartup();
    vi.mocked(IDBObjectStore.prototype.get).mockRestore();

    renameCanvas('Edited');
    await waitPastAutosave();
    window.dispatchEvent(new Event('pagehide'));
    await waitPastAutosave();

    expect(await storedWorkingCopyName()).toBe('Stored');
    expect(await storedFontKeys()).toEqual([orphanKey]);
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
    renderServices();

    renameCanvas('Edited');
    await waitPastAutosave();

    expect(await storedWorkingCopyName()).toBeNull();
    expect(useAppStatus.getState().errorMessage).toBe('The editor did not start cleanly: fonts broke');
  });

  describe('with a working copy set aside', () => {
    it('autosaves while one set aside in an earlier session is kept', async () => {
      const record = await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
        const summary = putSetAsideRecord(store, {
          source: 'working-copy',
          raw: '{oops',
          documentId: 'document-1',
          reason: 'Unexpected token',
        });
        return () => summary;
      });
      await refreshSetAside();
      renderServices();
      expect(useAppStatus.getState().setAside).toEqual([record]);
      expect(selectAutosaveHeldBy(useAppStatus.getState())).toBeNull();

      renameCanvas('Edited');
      await waitPastAutosave();

      expect(await storedWorkingCopyName()).toBe('Edited');
      expect(selectAutosaveIndicator(useAppStatus.getState())).toBe('stored');
    });

    it('autosaves nothing in the session that set it aside until it is discarded, then lists it no more', async () => {
      resetAppStatus();
      // Startup reads the saved canvas, finds it unreadable, and sets it aside.
      await new IndexedDbCanvasStore().write('{oops', 'document-1');
      await renderServicesAfterStartup();
      const [record] = useAppStatus.getState().setAside ?? [];
      expect(record).toMatchObject({ source: 'working-copy', documentId: 'document-1' });
      expect(useAppStatus.getState().setAside).toEqual([record]);
      expect(selectAutosaveHeldBy(useAppStatus.getState())).toBe(record!.id);
      expect(selectAutosaveIndicator(useAppStatus.getState())).toBe('off');

      renameCanvas('Edited');
      await waitPastAutosave();
      expect(await storedWorkingCopyName()).toBeNull();

      await act(async () => {
        await discardSetAsideRecord(record!.id);
      });

      expect(useAppStatus.getState().setAside).toEqual([]);
      await expect(listSetAside()).resolves.toEqual([]);
      await waitFor(async () => expect(await storedWorkingCopyName()).toBe('Edited'));
    });
  });
});
