import { act, renderHook, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetAppStatus } from '../editor/actions/appStatus';
import { importProjectFile } from '../editor/actions/documentLibrary';
import { loadDocumentLibrarySession } from '../editor/actions/documentLibrarySession';
import { resetFavorites, useFavorites } from '../editor/actions/favorites';
import { followFontList, uploadFont } from '../editor/actions/fontActions';
import { selectCanUndo } from '../editor/core/selectors';
import {
  createDefaultProjectDocument,
  createRectangleItem,
  createTextItem,
} from '../editor/document/documentDefaults';
import { serializeProjectDocument } from '../editor/document/documentSchema';
import type { DocumentFontReference, ProjectDocument, UploadedFont } from '../editor/document/documentTypes';
import type { PersistedUploadedFont } from '../editor/fonts/fontModel';
import { defaultCanvasPersistenceService } from '../editor/persistence/canvasPersistenceService';
import { defaultDocumentLibraryService } from '../editor/persistence/documentLibraryService';
import { defaultFavoriteLibraryService } from '../editor/persistence/favoriteLibraryService';
import {
  defaultUploadedFontPersistenceService,
  IndexedDbUploadedFontStore,
  toUploadedFontPersistenceKey,
} from '../editor/persistence/uploadedFontPersistenceService';
import { useEditorStore } from '../editor/state/store';
import { makeFileList } from '../test/clipboard';
import { clearDocumentLibrary } from '../test/documentLibrary';
import { resetEditorStore } from '../test/editorStore';
import { freshIndexedDbPerTest } from '../test/fakeIndexedDb';
import { useEditorServices } from './useEditorServices';
import { useEditorStartup } from './useEditorStartup';

const { mockRegisterFontFile, mockRegisterUploadedFontBytes } = vi.hoisted(() => ({
  mockRegisterFontFile: vi.fn(),
  mockRegisterUploadedFontBytes: vi.fn(),
}));

// No browser fonts here: the bundled fonts are in at once, and a picked or
// stored imported font is registered as what its name or record says.
vi.mock(import('../editor/fonts/browserFontLoader'), async () => {
  const actual =
    await vi.importActual<typeof import('../editor/fonts/browserFontLoader')>('../editor/fonts/browserFontLoader');
  return {
    ...actual,
    loadBundledFonts: vi.fn(() => ({ first: Promise.resolve(), all: Promise.resolve([]) })),
    registerFontFile: mockRegisterFontFile,
    registerUploadedFontBytes: mockRegisterUploadedFontBytes,
  };
});

/** No renderer in these tests: canvases are saved to the library without a preview. */
const getRendererHandle = () => null;

type ServicesProps = { dialogOpen?: boolean; fontsReady?: boolean };

/**
 * The services as the editor runs them, with the session's font list kept the
 * registry's as startup keeps it (`useEditorStartup`), once they have read the
 * favorites, which they do in the background.
 */
async function renderServices(initialProps: ServicesProps = {}) {
  const rendered = renderHook(
    ({ dialogOpen, fontsReady = true }: ServicesProps) => {
      useEffect(() => followFontList(), []);
      useEditorServices({ dialogOpen, fontsReady, getRendererHandle });
    },
    { initialProps },
  );
  await waitFor(() => {
    const { favoritesReady, favoriteFontsReady } = useFavorites.getState();
    expect(favoritesReady && favoriteFontsReady).toBe(true);
  });
  return rendered;
}

/** The services as the app mounts them: after startup has read what is stored. */
async function renderServicesAfterStartup() {
  const startup = renderHook(() => useEditorStartup());
  await waitFor(() => expect(startup.result.current.fontsReady).toBe(true));
  return renderServices();
}

/** Stores `font` as an earlier session did, with one byte to tell it by: a prune may delete it. */
function storeFontFromEarlierSession(font: UploadedFont, byte: number): Promise<void> {
  return new IndexedDbUploadedFontStore().write(toUploadedFontPersistenceKey(font), {
    ...font,
    kind: 'uploaded',
    bytes: new Uint8Array([byte]).buffer,
  });
}

/** The keys of the imported fonts stored in this browser. */
function storedFontKeys(): Promise<string[]> {
  return new IndexedDbUploadedFontStore().keys();
}

function uploadedFont(family: string, sourceName: string, weight: '400' | '700' = '400'): UploadedFont {
  return { family, sourceName, weight, style: 'normal', kind: 'uploaded' };
}

function reference({ family, sourceName, kind }: UploadedFont): DocumentFontReference {
  return { family, sourceName, kind };
}

/** Stores `document` as the saved canvas, as autosave did in an earlier session. */
function storeSavedCanvas(document: ProjectDocument): Promise<void> {
  return defaultCanvasPersistenceService.save(document, 'saved-canvas');
}

function session() {
  return useEditorStore.getState().editor.session;
}

describe('useEditorServices', () => {
  freshIndexedDbPerTest();

  beforeEach(async () => {
    resetFavorites();
    await clearDocumentLibrary();
    // A font saved by an earlier test is not one of this session's.
    await defaultUploadedFontPersistenceService.clear();
    // As startup leaves it when everything stored could be read.
    resetAppStatus({ setAside: [] });
    resetEditorStore();
    mockRegisterFontFile.mockReset();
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
    vi.restoreAllMocks();
  });

  it('leaves the selection and the undo history as they were when it mounts', async () => {
    const rectangleItem = createRectangleItem();
    resetEditorStore({
      document: { ...createDefaultProjectDocument(), nodes: [rectangleItem] },
      session: { selectedNodeIds: [rectangleItem.id] },
      history: { past: [createDefaultProjectDocument()] },
    });

    await renderServices();

    expect(session().selectedNodeIds).toEqual([rectangleItem.id]);
    expect(selectCanUndo(useEditorStore.getState().editor.history)).toBe(true);
  });

  it('reports a missing font only once the bundled fonts have all been loaded', async () => {
    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        fonts: [{ family: 'Slow Font', sourceName: 'SlowFont-Regular.ttf', kind: 'bundled' }],
        nodes: [createTextItem({ id: 'slow-text', fontFamily: 'Slow Font' })],
      },
    });

    const { rerender } = await renderServices({ fontsReady: false });
    // The font may simply not have arrived yet.
    expect(session().missingFontFamilies).toEqual([]);

    rerender({ fontsReady: true });
    await waitFor(() => {
      expect(session().missingFontFamilies).toEqual(['Slow Font']);
    });
  });

  describe('after startup has read the saved canvas', () => {
    it('restores the uploaded fonts the saved canvas references, from this browser', async () => {
      const posterSans = uploadedFont('Poster Sans', 'PosterSans-Regular.ttf');
      await storeSavedCanvas({
        ...createDefaultProjectDocument(),
        fonts: [reference(posterSans)],
        nodes: [createTextItem({ id: 'persisted-text', fontFamily: 'Poster Sans' })],
      });
      await storeFontFromEarlierSession(posterSans, 3);

      await renderServicesAfterStartup();

      await waitFor(() => expect(session().availableFonts).toContainEqual(posterSans));
      expect(mockRegisterUploadedFontBytes).toHaveBeenCalledExactlyOnceWith({
        ...posterSans,
        bytes: expect.any(ArrayBuffer),
      });
      expect(new Uint8Array(mockRegisterUploadedFontBytes.mock.calls[0][0].bytes)).toEqual(new Uint8Array([3]));
      expect(session().missingFontFamilies).toEqual([]);
    });

    it('restores every file of a family the saved canvas uses, and keeps them all when pruning', async () => {
      const boldFont = uploadedFont('Persist Probe', 'PersistProbe-Bold.otf', '700');
      const regularFont = uploadedFont('Persist Probe', 'PersistProbe-Regular.otf');
      // The font list also has the Bold file as an entry of its own.
      const boldEntry = { ...boldFont, family: 'Persist Probe Bold', weight: '400' as const };
      await storeSavedCanvas({
        ...createDefaultProjectDocument(),
        fonts: [reference(boldFont), reference(regularFont)],
        nodes: [createTextItem({ id: 'probe-text', fontFamily: 'Persist Probe' })],
      });
      await storeFontFromEarlierSession(boldFont, 7);
      await storeFontFromEarlierSession(regularFont, 4);
      // Used by nothing: the prune deletes it.
      await storeFontFromEarlierSession(uploadedFont('Orphan', 'Orphan-Regular.ttf'), 1);

      await renderServicesAfterStartup();

      await waitFor(() => expect(session().availableFonts).toEqual([boldFont, boldEntry, regularFont]));
      await waitFor(async () =>
        expect(await storedFontKeys()).toEqual(['uploaded:PersistProbe-Bold.otf', 'uploaded:PersistProbe-Regular.otf']),
      );
      expect(useEditorStore.getState().editor.document.fonts).toEqual([reference(boldFont), reference(regularFont)]);
      expect(session().missingFontFamilies).toEqual([]);
    });
  });

  it('still lists a font uploaded this session after a project is opened from a file', async () => {
    const posterSans = uploadedFont('Poster Sans', 'PosterSans-Regular.ttf');
    mockRegisterFontFile.mockResolvedValue(posterSans);
    await renderServices();
    await act(async () => {
      await uploadFont(makeFileList(new File(['font'], 'PosterSans-Regular.ttf', { type: 'font/ttf' })));
    });
    expect(session().availableFonts).toContainEqual(posterSans);

    const project = { ...createDefaultProjectDocument(), name: 'From a file' };
    let opened = false;
    await act(async () => {
      opened = await importProjectFile(makeFileList(new File([serializeProjectDocument(project)], 'project.json')));
    });

    expect(opened).toBe(true);
    expect(useEditorStore.getState().editor.document.name).toBe('From a file');
    expect(session().availableFonts).toContainEqual(posterSans);
  });

  it('prunes stored uploaded fonts that neither the canvas, the library nor a favorite uses', async () => {
    const canvasFont = uploadedFont('Canvas Font', 'CanvasFont-Regular.ttf');
    const favoriteFont = uploadedFont('Favorite Font', 'FavoriteFont-Regular.ttf');
    const libraryFont = uploadedFont('Library Font', 'LibraryFont-Regular.ttf');
    for (const [index, font] of [canvasFont, favoriteFont, libraryFont, uploadedFont('Orphan', 'Orphan-Regular.ttf')].entries()) {
      await storeFontFromEarlierSession(font, index);
    }
    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        fonts: [reference(canvasFont)],
        nodes: [createTextItem({ id: 'canvas-font-text', fontFamily: 'Canvas Font' })],
      },
    });
    await defaultFavoriteLibraryService.save({
      put: [
        {
          id: 'retained-favorite',
          name: 'Retained favorite',
          nodes: [],
          fonts: [reference(favoriteFont)],
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedAt: '2025-01-01T00:00:00.000Z',
        },
      ],
      order: ['retained-favorite'],
    });
    await defaultDocumentLibraryService.save(
      { id: 'library-document', name: 'In the library', createdAt: 1, updatedAt: 1, fonts: [reference(libraryFont)] },
      { ...createDefaultProjectDocument(), fonts: [reference(libraryFont)] },
      null,
    );
    // Startup reads the library before the editor mounts.
    await loadDocumentLibrarySession({ hasWorkingCopy: false });

    await renderServices();

    await waitFor(async () =>
      expect(await storedFontKeys()).toEqual([
        'uploaded:CanvasFont-Regular.ttf',
        'uploaded:FavoriteFont-Regular.ttf',
        'uploaded:LibraryFont-Regular.ttf',
      ]),
    );
  });

  it('prunes no uploaded fonts while it is unknown what the library holds', async () => {
    await storeFontFromEarlierSession(uploadedFont('Library Only', 'LibraryOnly-Regular.ttf'), 1);

    // No startup has read the library: a font only a library document uses must not be deleted.
    await renderServices();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(await storedFontKeys()).toEqual(['uploaded:LibraryOnly-Regular.ttf']);
  });

  it('adds the shortcut listeners once, however often it renders, and again after a remount', async () => {
    const added = vi.spyOn(document, 'addEventListener');
    const removed = vi.spyOn(document, 'removeEventListener');
    const pasteListeners = (spy: typeof added) => spy.mock.calls.filter(([type]) => type === 'paste').length;
    const first = await renderServices({ dialogOpen: false });

    // A change to the canvas, and a dialog opening and closing, each render it again.
    for (let index = 0; index < 10; index++) {
      act(() => {
        useEditorStore.getState().dispatch({ type: 'insert_nodes', nodes: [createRectangleItem()] });
      });
      first.rerender({ dialogOpen: index % 2 === 0 });
    }
    expect(pasteListeners(added)).toBe(1);
    expect(pasteListeners(removed)).toBe(0);

    first.unmount();
    expect(pasteListeners(removed)).toBe(1);
    await renderServices();
    expect(pasteListeners(added)).toBe(2);
  });

  it('suspends the shortcuts while a dialog of the app is open (#56)', async () => {
    const rectangleItem = createRectangleItem();
    resetEditorStore({
      document: { ...createDefaultProjectDocument(), nodes: [rectangleItem] },
      session: { selectedNodeIds: [rectangleItem.id] },
    });
    const { rerender } = await renderServices({ dialogOpen: true });
    const dialogButton = document.createElement('button');
    document.body.appendChild(dialogButton);
    const pressDelete = () =>
      act(() => {
        dialogButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
      });

    try {
      pressDelete();
      expect(useEditorStore.getState().editor.document.nodes).toHaveLength(1);

      rerender({ dialogOpen: false });
      pressDelete();
      expect(useEditorStore.getState().editor.document.nodes).toHaveLength(0);
    } finally {
      dialogButton.remove();
    }
  });
});
