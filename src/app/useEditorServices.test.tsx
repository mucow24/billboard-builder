import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { copyPngToClipboard, exportPng, importImageFiles, saveToJson } from '../editor/actions/fileActions';
import { uploadFont } from '../editor/actions/fontActions';
import { answerLeaveRequest, importProjectFile, newDocument } from '../editor/actions/documentLibrary';
import { useDocumentLibrarySession } from '../editor/actions/documentLibrarySession';
import { useEditorUnderTest } from '../test/editorView';
import { useEditorStartup } from './useEditorStartup';
import type { CanvasPersistenceService } from '../editor/persistence/canvasPersistenceService';
import type { defaultFavoriteLibraryService, StoredFavorite } from '../editor/persistence/favoriteLibraryService';
import type { UploadedFontPersistenceService } from '../editor/persistence/uploadedFontPersistenceService';
import {
  createDefaultProjectDocument,
  createRectangleItem,
  createTextItem,
} from '../editor/document/documentDefaults';
import { collectLeafItems } from '../editor/document/sceneGraph';
import { parseFontSourceName, type PersistedUploadedFont } from '../editor/fonts/fontModel';
import { useEditorStore } from '../editor/state/store';
import { resetAppStatus } from '../editor/actions/appStatus';
import { loadDocumentLibrarySession } from '../editor/actions/documentLibrarySession';
import { defaultDocumentLibraryService } from '../editor/persistence/documentLibraryService';
import { makeFileList } from '../test/clipboard';
import { clearDocumentLibrary } from '../test/documentLibrary';
import { resetEditorStore } from '../test/editorStore';
import { freshIndexedDbPerTest } from '../test/fakeIndexedDb';
import { resetFavorites } from '../editor/actions/favorites';

const {
  mockCanvasPersistenceService,
  mockDownloadProject,
  mockDownloadPng,
  mockCopyPngToClipboard,
  mockImportImageFile,
  mockReadProjectFile,
  mockRegisterFontFile,
  mockRegisterUploadedFontBytes,
  mockFavoriteLibraryService,
  mockUploadedFontPersistenceService,
} = vi.hoisted(() => ({
  mockCanvasPersistenceService: {
    load: vi.fn().mockResolvedValue(null),
    save: vi.fn().mockResolvedValue(undefined),
    loadDocumentId: vi.fn().mockResolvedValue(null),
  },
  mockDownloadProject: vi.fn(),
  mockDownloadPng: vi.fn(),
  mockCopyPngToClipboard: vi.fn(),
  mockImportImageFile: vi.fn(),
  mockReadProjectFile: vi.fn(),
  mockRegisterFontFile: vi.fn(),
  mockRegisterUploadedFontBytes: vi.fn(),
  mockFavoriteLibraryService: {
    load: vi.fn(async () => ({ favorites: [] as unknown[], skipped: 0, unreadable: [] as unknown[] })),
    save: vi.fn().mockResolvedValue(undefined),
    setAside: vi.fn().mockResolvedValue(undefined),
  },
  mockUploadedFontPersistenceService: {
    clear: vi.fn().mockResolvedValue(undefined),
    loadByReferences: vi.fn().mockResolvedValue([]),
    pruneUnreferenced: vi.fn().mockResolvedValue(undefined),
    save: vi.fn().mockResolvedValue(undefined),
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
    defaultUploadedFontPersistenceService: mockUploadedFontPersistenceService as unknown as UploadedFontPersistenceService,
  };
});

vi.mock(import('../editor/io/exportPng'), () => ({
  downloadPng: mockDownloadPng,
  copyPngToClipboard: mockCopyPngToClipboard,
}));

vi.mock(import('../editor/io/images'), async () => {
  const actual =
    await vi.importActual<typeof import('../editor/io/images')>('../editor/io/images');
  return {
    ...actual,
    importImageFile: mockImportImageFile,
  };
});

vi.mock(import('../editor/io/projectFile'), async () => {
  const actual =
    await vi.importActual<typeof import('../editor/io/projectFile')>('../editor/io/projectFile');
  return {
    ...actual,
    downloadProject: mockDownloadProject,
    readProjectFile: mockReadProjectFile,
  };
});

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

/** Canvas > New on a canvas with unsaved changes, answering the question with Discard. */
async function startNewCanvasDiscardingChanges() {
  let started: Promise<boolean> = Promise.resolve(false);
  act(() => {
    started = newDocument();
  });
  await waitFor(() => {
    expect(useDocumentLibrarySession.getState().leaveRequest).not.toBeNull();
  });
  await act(async () => {
    answerLeaveRequest('discard');
    await started;
  });
}

/** Renders the controller, and waits for it to have read the favorites, which it does in the background. */
async function renderController() {
  const rendered = renderHook(() => useEditorUnderTest({ fontsReady: true, getRendererHandle }));
  await waitFor(() => {
    expect(rendered.result.current.state.favoriteFontNames).not.toBeNull();
  });
  return rendered;
}

/** The controller as the app mounts it: after startup has loaded the saved canvas. */
async function renderControllerAfterStartup() {
  const startup = renderHook(() => useEditorStartup());
  await waitFor(() => {
    expect(startup.result.current.fontsReady).toBe(true);
  });
  return renderController();
}

describe('useEditorServices', () => {
  beforeEach(() => resetFavorites());
  // The favorite fonts are read from it.
  freshIndexedDbPerTest();

  beforeEach(async () => {
    await clearDocumentLibrary();
    mockCanvasPersistenceService.load.mockResolvedValue(null);
    mockCanvasPersistenceService.save.mockResolvedValue(undefined);
    mockDownloadProject.mockReset();
    mockDownloadPng.mockReset();
    mockImportImageFile.mockReset();
    mockReadProjectFile.mockReset();
    mockRegisterFontFile.mockReset();
    mockRegisterUploadedFontBytes.mockReset();
    mockFavoriteLibraryService.load.mockResolvedValue({ favorites: [], skipped: 0, unreadable: [] });
    // As startup leaves it when everything stored could be read.
    resetAppStatus({ setAside: [] });
    mockFavoriteLibraryService.save.mockReset().mockResolvedValue(undefined);
    mockUploadedFontPersistenceService.clear.mockReset();
    mockUploadedFontPersistenceService.loadByReferences.mockReset();
    mockUploadedFontPersistenceService.loadByReferences.mockResolvedValue([]);
    mockUploadedFontPersistenceService.pruneUnreferenced.mockReset();
    mockUploadedFontPersistenceService.pruneUnreferenced.mockResolvedValue(undefined);
    mockUploadedFontPersistenceService.save.mockReset();
    mockUploadedFontPersistenceService.save.mockResolvedValue(undefined);
    resetEditorStore();
  });

  it('exposes selected item state and undo availability', async () => {
    const rectangleItem = createRectangleItem();
    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [rectangleItem],
      },
      session: {
        selectedNodeIds: [rectangleItem.id],
      },
      history: {
        past: [createDefaultProjectDocument()],
      },
    });

    const { result } = await renderController();


    expect(useEditorStore.getState().editor.session.selectedNodeIds[0]).toBe(rectangleItem.id);
    expect(result.current.state.canUndo).toBe(true);
  });

  it('imports uploaded images and clears any prior error state', async () => {
    const file = new File(['image'], 'poster.png', { type: 'image/png' });
    mockImportImageFile.mockResolvedValue({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      width: 640,
      height: 320,
      sourceName: 'poster.png',
    });

    const { result } = await renderController();

    await act(async () => {
      await importImageFiles(makeFileList(file));
    });

    await waitFor(() => {
      expect(result.current.state.document.nodes.flatMap(collectLeafItems)).toHaveLength(1);
    });

    expect(mockImportImageFile).toHaveBeenCalledWith(file);
    expect(result.current.state.document.nodes.flatMap(collectLeafItems)[0]).toMatchObject({
      kind: 'image',
      name: 'poster.png',
      originalWidth: 640,
      originalHeight: 320,
    });
    expect(result.current.state.errorMessage).toBeNull();
  });

  it('surfaces image, font, and project open errors', async () => {
    const imageFile = new File(['image'], 'broken.png', { type: 'image/png' });
    const fontFile = new File(['font'], 'broken.ttf', { type: 'font/ttf' });
    const projectFile = new File(['{}'], 'broken.json', { type: 'application/json' });

    mockImportImageFile.mockRejectedValue(new Error('image nope'));
    mockRegisterFontFile.mockRejectedValue(new Error('font nope'));
    mockReadProjectFile.mockRejectedValue(new Error('project nope'));

    const { result } = await renderController();


    await act(async () => {
      await importImageFiles(makeFileList(imageFile));
    });
    await waitFor(() => {
      expect(result.current.state.errorMessage).toBe('Failed to import image: image nope');
    });

    await act(async () => {
      await uploadFont(makeFileList(fontFile));
    });
    await waitFor(() => {
      expect(result.current.state.errorMessage).toBe('Failed to add font: “broken.ttf” is not a font the browser can use.');
    });

    await act(async () => {
      await importProjectFile(makeFileList(projectFile));
    });
    await waitFor(() => {
      expect(result.current.state.errorMessage).toBe('Failed to open project: project nope');
    });
  });

  it('registers uploaded fonts, opens projects, and delegates save/export actions', async () => {
    const fontFile = new File(['font'], 'PosterSans.ttf', { type: 'font/ttf' });
    const fontBytes = new Uint8Array([5, 4, 3]).buffer;
    Object.defineProperty(fontFile, 'arrayBuffer', {
      configurable: true,
      value: async () => fontBytes,
    });
    const textItem = createTextItem({ id: 'font-target' });
    const projectDocument = {
      ...createDefaultProjectDocument(),
      background: '#112233',
    };
    const stageExport = vi.fn(async () => 'data:image/png;base64,stage');
    const stage = { getSceneRoot: () => null, pickSceneNode: () => null, getCanvasElement: () => null, exportToDataURL: stageExport };
    mockRegisterFontFile.mockResolvedValue({
      family: 'Poster Sans',
      sourceName: 'PosterSans.ttf',
      weight: '400',
      style: 'normal',
      kind: 'uploaded',
    });
    mockReadProjectFile.mockResolvedValue(projectDocument);

    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [textItem],
      },
      session: {
        selectedNodeIds: [textItem.id],
      },
    });

    const { result } = await renderController();


    await act(async () => {
      await uploadFont(makeFileList(fontFile));
    });
    await waitFor(() => {
      expect(result.current.state.availableFonts).toContainEqual({
        family: 'Poster Sans',
        sourceName: 'PosterSans.ttf',
        weight: '400',
        style: 'normal',
        kind: 'uploaded',
      });
    });
    expect(mockUploadedFontPersistenceService.save).toHaveBeenCalledWith(
      {
        family: 'Poster Sans',
        sourceName: 'PosterSans.ttf',
        weight: '400',
        style: 'normal',
        kind: 'uploaded',
      },
      fontBytes,
    );
    expect(result.current.state.document.fonts).toEqual([]);

    act(() => {
      useEditorStore.getState().updateSelectionItems({ fontFamily: 'Poster Sans' });
    });

    await waitFor(() => {
      expect(result.current.state.document.fonts).toContainEqual({
        family: 'Poster Sans',
        sourceName: 'PosterSans.ttf',
        kind: 'uploaded',
      });
    });
    // The canvas has unsaved changes by now: opening a file over it asks first.
    let opened: Promise<boolean> = Promise.resolve(false);
    act(() => {
      opened = importProjectFile(makeFileList(new File(['{}'], 'project.json')));
    });
    await waitFor(() => {
      expect(useDocumentLibrarySession.getState().leaveRequest).toEqual({
        documentName: 'Untitled canvas',
        neverSaved: true,
        forCopy: false,
      });
    });
    await act(async () => {
      answerLeaveRequest('discard');
      await opened;
    });
    expect(useDocumentLibrarySession.getState().leaveRequest).toBeNull();
    // As a browser does: the write ends once the picture it was handed is there (B46).
    mockCopyPngToClipboard.mockImplementation(async (picture: Promise<string>) => void (await picture));
    let clipboardOk: boolean | undefined;
    let clipboardNoHandle: boolean | undefined;
    await act(async () => {
      await exportPng(null);
      await exportPng(stage);
      saveToJson();
      clipboardNoHandle = await copyPngToClipboard(null);
      clipboardOk = await copyPngToClipboard(stage);
    });
    expect(clipboardNoHandle).toBe(false);
    expect(clipboardOk).toBe(true);
    expect(mockCopyPngToClipboard).toHaveBeenCalledOnce();
    // The clipboard is handed a promise of the picture, in the click (B46).
    await expect(mockCopyPngToClipboard.mock.calls[0][0]).resolves.toBe('data:image/png;base64,stage');

    mockCopyPngToClipboard.mockImplementationOnce(async (picture: Promise<string>) => {
      await picture;
      throw new Error('clipboard nope');
    });
    let clipboardFailed: boolean | undefined;
    await act(async () => {
      clipboardFailed = await copyPngToClipboard(stage);
    });
    expect(clipboardFailed).toBe(false);
    await waitFor(() => {
      expect(result.current.state.errorMessage).toBe('Failed to copy to clipboard: clipboard nope');
    });

    await waitFor(() => {
      expect(result.current.state.document.background).toBe('#112233');
    });

    expect(result.current.state.availableFonts).toContainEqual({
      family: 'Poster Sans',
      sourceName: 'PosterSans.ttf',
      weight: '400',
      style: 'normal',
      kind: 'uploaded',
    });
    expect(mockDownloadPng).toHaveBeenCalledOnce();
    expect(mockDownloadPng).toHaveBeenCalledWith('data:image/png;base64,stage', 'Untitled canvas.png');
    expect(stageExport).toHaveBeenCalledWith({
      x: 0,
      y: 0,
      contentWidth: 2048,
      contentHeight: 2048,
      pixelRatio: 1,
      mimeType: 'image/png',
      afterChange: false,
      // A file: its text drawn at the export's resolution (B3).
      screenText: false,
    });
    expect(mockDownloadProject).toHaveBeenCalledOnce();
  });

  it('ignores stale missing-font references that are no longer used by any text node', async () => {
    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        fonts: [
          {
            family: 'Ghost Font',
            sourceName: 'GhostFont-Regular.ttf',
            kind: 'bundled',
          },
        ],
        nodes: [
          createTextItem({
            id: 'body-text',
            fontFamily: 'Arial',
          }),
        ],
      },
    });

    const { result } = await renderController();


    expect(result.current.state.document.fonts).toEqual([]);
    expect(useEditorStore.getState().editor.session.missingFontFamilies).toEqual([]);
  });

  it('reports a missing font only once the bundled fonts have all been loaded', async () => {
    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        fonts: [{ family: 'Slow Font', sourceName: 'SlowFont-Regular.ttf', kind: 'bundled' }],
        nodes: [createTextItem({ id: 'slow-text', fontFamily: 'Slow Font' })],
      },
    });

    const { rerender } = renderHook(
      ({ fontsReady }: { fontsReady: boolean }) => useEditorUnderTest({ fontsReady, getRendererHandle }),
      { initialProps: { fontsReady: false } },
    );
    // The font may simply not have arrived yet.
    expect(useEditorStore.getState().editor.session.missingFontFamilies).toEqual([]);

    rerender({ fontsReady: true });
    await waitFor(() => {
      expect(useEditorStore.getState().editor.session.missingFontFamilies).toEqual(['Slow Font']);
    });
  });

  it('restores uploaded fonts referenced by the persisted canvas document during bootstrap', async () => {
    const persistedDocument = {
      ...createDefaultProjectDocument(),
      fonts: [
        {
          family: 'Poster Sans',
          sourceName: 'PosterSans-Regular.ttf',
          kind: 'uploaded' as const,
        },
      ],
      nodes: [
        createTextItem({
          id: 'persisted-text',
          fontFamily: 'Poster Sans',
        }),
      ],
    };
    mockCanvasPersistenceService.load.mockResolvedValue(persistedDocument);
    mockUploadedFontPersistenceService.loadByReferences.mockResolvedValue([
      {
        family: 'Poster Sans',
        sourceName: 'PosterSans-Regular.ttf',
        weight: '400',
        style: 'normal',
        kind: 'uploaded',
        bytes: new Uint8Array([1, 2, 3]).buffer,
      },
    ]);
    mockRegisterUploadedFontBytes.mockResolvedValue({
      family: 'Poster Sans',
      sourceName: 'PosterSans-Regular.ttf',
      weight: '400',
      style: 'normal',
      kind: 'uploaded',
    });

    const { result } = await renderControllerAfterStartup();

    await waitFor(() => {
      expect(result.current.state.availableFonts).toContainEqual({
        family: 'Poster Sans',
        sourceName: 'PosterSans-Regular.ttf',
        weight: '400',
        style: 'normal',
        kind: 'uploaded',
      });
    });

    expect(mockUploadedFontPersistenceService.loadByReferences).toHaveBeenCalledWith(
      persistedDocument.fonts,
    );
    expect(mockRegisterUploadedFontBytes).toHaveBeenCalledWith({
      family: 'Poster Sans',
      sourceName: 'PosterSans-Regular.ttf',
      weight: '400',
      style: 'normal',
      kind: 'uploaded',
      bytes: expect.any(ArrayBuffer),
    });
    expect(useEditorStore.getState().editor.session.missingFontFamilies).toEqual([]);
  });

  it('saves a selected node as a favorite and inserts it with cumulative offsets', async () => {
    const rectangle = createRectangleItem({
      id: 'favorite-rectangle',
      x: 180,
      y: 240,
    });
    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [rectangle],
      },
      session: {
        selectedNodeIds: [rectangle.id],
      },
    });

    const { result } = await renderController();


    let wasSaved = false;
    await act(async () => {
      wasSaved = await result.current.actions.saveSelectionAsFavorite();
    });

    expect(wasSaved).toBe(true);
    // The new favorite only: the others are not written again.
    expect(mockFavoriteLibraryService.save).toHaveBeenCalledExactlyOnceWith({
      put: [result.current.state.favorites[0]],
      order: [result.current.state.favorites[0]!.id],
    });
    expect(result.current.state.favorites).toHaveLength(1);
    expect(result.current.state.favorites[0]).toMatchObject({
      name: 'Rectangle favorite',
      nodes: [expect.objectContaining({ id: rectangle.id })],
    });

    const savedFavoriteId = result.current.state.favorites[0]!.id;

    await act(async () => {
      await result.current.actions.insertFavorite(savedFavoriteId);
      await result.current.actions.insertFavorite(savedFavoriteId);
    });

    const insertedRectangles = result.current.state.document.nodes.flatMap(collectLeafItems).filter(
      (item) => item.kind === 'rectangle',
    );
    expect(insertedRectangles).toHaveLength(3);
    expect(insertedRectangles.map((item) => item.x)).toEqual([180, 204, 228]);
  });

  it('merges stored font references when inserting a text favorite into a reset document', async () => {
    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        fonts: [
          {
            family: 'Poster Sans',
            sourceName: 'PosterSans-Regular.ttf',
            kind: 'uploaded',
          },
        ],
        nodes: [
          createRectangleItem({ id: 'placeholder' }),
          createRectangleItem({ id: 'placeholder-2', x: 300 }),
        ],
      },
    });

    const { result } = await renderController();


    act(() => {
      useEditorStore.getState().loadDocument({
        ...createDefaultProjectDocument(),
        fonts: [
          {
            family: 'Poster Sans',
            sourceName: 'PosterSans-Regular.ttf',
            kind: 'uploaded',
          },
        ],
        nodes: [
          createTextItem({
            id: 'favorite-text',
            fontFamily: 'Poster Sans',
          }),
        ],
      });
      useEditorStore.getState().selectSingleNode('favorite-text');
    });

    await act(async () => {
      await result.current.actions.saveSelectionAsFavorite();
    });
    await startNewCanvasDiscardingChanges();

    const savedFavoriteId = result.current.state.favorites[0]!.id;

    mockUploadedFontPersistenceService.loadByReferences.mockResolvedValue([
      {
        family: 'Poster Sans',
        sourceName: 'PosterSans-Regular.ttf',
        weight: '400',
        style: 'normal',
        kind: 'uploaded',
        bytes: new Uint8Array([1, 2, 3]).buffer,
      },
    ]);
    mockRegisterUploadedFontBytes.mockResolvedValue({
      family: 'Poster Sans',
      sourceName: 'PosterSans-Regular.ttf',
      weight: '400',
      style: 'normal',
      kind: 'uploaded',
    });

    await act(async () => {
      await result.current.actions.insertFavorite(savedFavoriteId);
    });

    expect(result.current.state.document.fonts).toContainEqual({
      family: 'Poster Sans',
      sourceName: 'PosterSans-Regular.ttf',
      kind: 'uploaded',
    });
    expect(
      result.current.state.document.nodes.flatMap(collectLeafItems).some(
        (item) => item.kind === 'text' && item.fontFamily === 'Poster Sans',
      ),
    ).toBe(true);
  });

  it('restores missing uploaded fonts before inserting a favorite', async () => {
    const persistedFavorites: StoredFavorite[] = [
      {
        id: 'persisted-favorite',
        name: 'Persisted favorite',
        nodes: [
          createTextItem({
            id: 'favorite-text',
            fontFamily: 'Poster Sans',
          }),
        ],
        fonts: [
          {
            family: 'Poster Sans',
            sourceName: 'PosterSans-Regular.ttf',
            kind: 'uploaded' as const,
          },
        ],
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-01-01T00:00:00.000Z',
      },
    ];
    mockFavoriteLibraryService.load.mockResolvedValue({ favorites: persistedFavorites, skipped: 0, unreadable: [] } as never);
    mockUploadedFontPersistenceService.loadByReferences.mockResolvedValue([
      {
        family: 'Poster Sans',
        sourceName: 'PosterSans-Regular.ttf',
        weight: '400',
        style: 'normal',
        kind: 'uploaded',
        bytes: new Uint8Array([9, 9, 9]).buffer,
      },
    ]);
    mockRegisterUploadedFontBytes.mockResolvedValue({
      family: 'Poster Sans',
      sourceName: 'PosterSans-Regular.ttf',
      weight: '400',
      style: 'normal',
      kind: 'uploaded',
    });

    const { result } = await renderController();

    await waitFor(() => {
      expect(result.current.state.favorites).toHaveLength(1);
    });

    await act(async () => {
      await result.current.actions.insertFavorite('persisted-favorite');
    });

    expect(mockUploadedFontPersistenceService.loadByReferences).toHaveBeenCalledWith([
      {
        family: 'Poster Sans',
        sourceName: 'PosterSans-Regular.ttf',
        kind: 'uploaded',
      },
    ]);
    expect(mockRegisterUploadedFontBytes).toHaveBeenCalled();
    expect(result.current.state.availableFonts).toContainEqual({
      family: 'Poster Sans',
      sourceName: 'PosterSans-Regular.ttf',
      weight: '400',
      style: 'normal',
      kind: 'uploaded',
    });
    expect(
      result.current.state.document.nodes.flatMap(collectLeafItems).some(
        (item) => item.kind === 'text' && item.fontFamily === 'Poster Sans',
      ),
    ).toBe(true);
  });

  it('prunes persisted uploaded fonts using canvas, library and favorite references as the retention set', async () => {
    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        fonts: [
          {
            family: 'Canvas Font',
            sourceName: 'CanvasFont-Regular.ttf',
            kind: 'uploaded',
          },
        ],
        nodes: [
          createTextItem({
            id: 'canvas-font-text',
            fontFamily: 'Canvas Font',
          }),
        ],
      },
    });
    const retainedFavorites: StoredFavorite[] = [
      {
        id: 'retained-favorite',
        name: 'Retained favorite',
        nodes: [],
        fonts: [
          {
            family: 'Favorite Font',
            sourceName: 'FavoriteFont-Regular.ttf',
            kind: 'uploaded' as const,
          },
        ],
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-01-01T00:00:00.000Z',
      },
    ];
    mockFavoriteLibraryService.load.mockResolvedValue({ favorites: retainedFavorites, skipped: 0, unreadable: [] } as never);
    const libraryFont = {
      family: 'Library Font',
      sourceName: 'LibraryFont-Regular.ttf',
      kind: 'uploaded' as const,
    };
    await defaultDocumentLibraryService.save(
      {
        id: 'library-document',
        name: 'In the library',
        createdAt: 1,
        updatedAt: 1,
        fonts: [libraryFont],
      },
      { ...createDefaultProjectDocument(), fonts: [libraryFont] },
      null,
    );
    // Startup reads the library before the editor mounts.
    await loadDocumentLibrarySession({ hasWorkingCopy: false });

    await renderController();

    await waitFor(() => {
      expect(mockUploadedFontPersistenceService.pruneUnreferenced).toHaveBeenCalled();
    });

    expect(mockUploadedFontPersistenceService.pruneUnreferenced).toHaveBeenCalledWith(
      expect.arrayContaining([
        {
          family: 'Canvas Font',
          sourceName: 'CanvasFont-Regular.ttf',
          kind: 'uploaded',
        },
        {
          family: 'Favorite Font',
          sourceName: 'FavoriteFont-Regular.ttf',
          kind: 'uploaded',
        },
        libraryFont,
      ]),
    );
  });

  it('prunes no uploaded fonts while it is unknown what the library holds', async () => {
    // No startup has read the library: a font only a library document uses must not be deleted.
    await renderController();

    await waitFor(() => {
      expect(mockFavoriteLibraryService.load).toHaveBeenCalled();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(mockUploadedFontPersistenceService.pruneUnreferenced).not.toHaveBeenCalled();
  });

  describe('an uploaded font family with several files', () => {
    const boldReference = {
      family: 'Persist Probe',
      sourceName: 'PersistProbe-Bold.otf',
      kind: 'uploaded' as const,
    };
    const regularReference = {
      family: 'Persist Probe',
      sourceName: 'PersistProbe-Regular.otf',
      kind: 'uploaded' as const,
    };
    const boldFont = { ...boldReference, weight: '700' as const, style: 'normal' as const };
    const regularFont = { ...regularReference, weight: '400' as const, style: 'normal' as const };
    // The font list also has the Bold file as an entry of its own.
    const boldEntry = { ...boldFont, family: 'Persist Probe Bold', weight: '400' as const };
    const storedFonts: PersistedUploadedFont[] = [
      { ...boldFont, bytes: new Uint8Array([7]).buffer },
      { ...regularFont, bytes: new Uint8Array([4]).buffer },
    ];

    function fontUpload(fileName: string): FileList {
      const file = new File(['font'], fileName, { type: 'font/otf' });
      Object.defineProperty(file, 'arrayBuffer', {
        configurable: true,
        value: async () => new Uint8Array([1]).buffer,
      });
      return makeFileList(file);
    }

    function documentSetInPersistProbe(fonts = [boldReference, regularReference]) {
      return {
        ...createDefaultProjectDocument(),
        fonts,
        nodes: [createTextItem({ id: 'probe-text', fontFamily: 'Persist Probe' })],
      };
    }

    async function renderWithSelectedText() {
      const textItem = createTextItem({ id: 'font-target' });
      resetEditorStore({
        document: { ...createDefaultProjectDocument(), nodes: [textItem] },
        session: { selectedNodeIds: [textItem.id] },
      });
      const rendered = await renderController();
      return rendered;
    }

    beforeEach(() => {
      // As in the real loader, the family, weight and style come from the file name.
      mockRegisterFontFile.mockImplementation(async (file: File) => ({
        ...parseFontSourceName(file.name),
        kind: 'uploaded',
      }));
      mockRegisterUploadedFontBytes.mockImplementation(
        async ({ family, sourceName, weight, style, kind }: PersistedUploadedFont) => ({
          family,
          sourceName,
          weight,
          style,
          kind,
        }),
      );
    });

    it('references every uploaded file of the family chosen for the selected text', async () => {
      const { result } = await renderWithSelectedText();

      await act(async () => {
        await uploadFont(fontUpload('PersistProbe-Bold.otf'));
      });
      await act(async () => {
        await uploadFont(fontUpload('PersistProbe-Regular.otf'));
      });
      expect(result.current.state.availableFonts).toEqual([boldFont, boldEntry, regularFont]);
      // Uploading alone does not put a font in the document.
      expect(result.current.state.document.fonts).toEqual([]);

      act(() => {
        useEditorStore.getState().updateSelectionItems({ fontFamily: 'Persist Probe' });
      });

      expect(result.current.state.document.fonts).toEqual([boldReference, regularReference]);
    });

    it('references a file uploaded after its family was chosen', async () => {
      const { result } = await renderWithSelectedText();

      await act(async () => {
        await uploadFont(fontUpload('PersistProbe-Bold.otf'));
      });
      act(() => {
        useEditorStore.getState().updateSelectionItems({ fontFamily: 'Persist Probe' });
      });
      expect(result.current.state.document.fonts).toEqual([boldReference]);

      await act(async () => {
        await uploadFont(fontUpload('PersistProbe-Regular.otf'));
      });

      expect(result.current.state.document.fonts).toEqual([boldReference, regularReference]);
      expect(
        mockUploadedFontPersistenceService.save.mock.calls.map(([font]) => font.sourceName),
      ).toEqual(['PersistProbe-Bold.otf', 'PersistProbe-Regular.otf']);
    });

    it('restores every referenced file at startup and keeps them all when pruning', async () => {
      const persistedDocument = documentSetInPersistProbe();
      mockCanvasPersistenceService.load.mockResolvedValue(persistedDocument);
      mockUploadedFontPersistenceService.loadByReferences.mockResolvedValue(storedFonts);

      const { result } = await renderControllerAfterStartup();

      await waitFor(() => {
        expect(result.current.state.availableFonts).toEqual([boldFont, boldEntry, regularFont]);
      });
      expect(mockUploadedFontPersistenceService.loadByReferences).toHaveBeenCalledWith([
        boldReference,
        regularReference,
      ]);
      await waitFor(() => {
        expect(mockUploadedFontPersistenceService.pruneUnreferenced).toHaveBeenCalledWith([
          boldReference,
          regularReference,
        ]);
      });
      expect(result.current.state.document.fonts).toEqual([boldReference, regularReference]);
      expect(useEditorStore.getState().editor.session.missingFontFamilies).toEqual([]);
    });

    it('saves a favorite with every file of its family and restores them all on insert', async () => {
      resetEditorStore({
        document: documentSetInPersistProbe(),
        session: { selectedNodeIds: ['probe-text'] },
      });
      const { result } = await renderController();

      await act(async () => {
        await result.current.actions.saveSelectionAsFavorite();
      });
      await startNewCanvasDiscardingChanges();
      const favorite = result.current.state.favorites[0]!;
      expect(favorite.fonts).toEqual([boldReference, regularReference]);
      expect(result.current.state.document.fonts).toEqual([]);

      mockUploadedFontPersistenceService.loadByReferences.mockResolvedValue(storedFonts);
      await act(async () => {
        await result.current.actions.insertFavorite(favorite.id);
      });

      expect(mockUploadedFontPersistenceService.loadByReferences).toHaveBeenLastCalledWith([
        boldReference,
        regularReference,
      ]);
      expect(result.current.state.availableFonts).toEqual([boldFont, boldEntry, regularFont]);
      expect(result.current.state.document.fonts).toEqual([boldReference, regularReference]);
    });

    it('references the files uploaded this session when inserting a favorite saved with only one of them', async () => {
      const savedBeforeTheBoldUpload: StoredFavorite = {
        id: 'regular-only-favorite',
        name: 'Regular only',
        nodes: [createTextItem({ id: 'favorite-text', fontFamily: 'Persist Probe' })],
        fonts: [regularReference],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      mockFavoriteLibraryService.load.mockResolvedValue({ favorites: [savedBeforeTheBoldUpload], skipped: 0, unreadable: [] } as never);
      mockUploadedFontPersistenceService.loadByReferences.mockResolvedValue([storedFonts[1]]);

      const { result } = await renderController();
      await waitFor(() => {
        expect(result.current.state.favorites).toHaveLength(1);
      });
      await act(async () => {
        await uploadFont(fontUpload('PersistProbe-Bold.otf'));
      });
      await act(async () => {
        await result.current.actions.insertFavorite('regular-only-favorite');
      });

      expect(result.current.state.document.fonts).toEqual([regularReference, boldReference]);
    });
  });

  it('returns false when no nodes are selected', async () => {
    const { result } = await renderController();


    await expect(result.current.actions.saveSelectionAsFavorite()).resolves.toBe(false);
    expect(mockFavoriteLibraryService.save).not.toHaveBeenCalled();
  });

  it('reorders favorites and persists the new order', async () => {
    const favA: StoredFavorite = {
      id: 'fav-a',
      name: 'Alpha',
      nodes: [],
      fonts: [],
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    };
    const favB: StoredFavorite = {
      id: 'fav-b',
      name: 'Bravo',
      nodes: [],
      fonts: [],
      createdAt: '2026-03-02T00:00:00.000Z',
      updatedAt: '2026-03-02T00:00:00.000Z',
    };
    mockFavoriteLibraryService.load.mockResolvedValue({ favorites: [favA, favB], skipped: 0, unreadable: [] } as never);

    const { result } = await renderController();

    await waitFor(() => {
      expect(result.current.state.favorites).toHaveLength(2);
    });

    await act(async () => {
      await result.current.actions.reorderFavorite('fav-b', 'fav-a');
    });

    expect(result.current.state.favorites.map((f) => f.id)).toEqual(['fav-b', 'fav-a']);
    // The order only: no favorite is written again.
    expect(mockFavoriteLibraryService.save).toHaveBeenCalledExactlyOnceWith({
      order: ['fav-b', 'fav-a'],
    });
  });

  it('moves the favorite the user moved when a reorder starts before the one before it is shown', async () => {
    const favorite = (id: string): StoredFavorite => ({
      id,
      name: id,
      nodes: [],
      fonts: [],
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    });
    mockFavoriteLibraryService.load.mockResolvedValue({
      favorites: [favorite('fav-a'), favorite('fav-b'), favorite('fav-c')],
      skipped: 0,
      unreadable: [],
    } as never);
    const { result } = await renderController();
    await waitFor(() => {
      expect(result.current.state.favorites).toHaveLength(3);
    });
    let finishFirstWrite = () => {};
    mockFavoriteLibraryService.save.mockImplementationOnce(
      () => new Promise<void>((resolve) => (finishFirstWrite = resolve)),
    );

    // Both gestures are made on the list as shown, a, b, c: c to the top,
    // then, before that is stored and shown, a to the end.
    let reorders: Promise<boolean[]> = Promise.resolve([]);
    act(() => {
      reorders = Promise.all([
        result.current.actions.reorderFavorite('fav-c', 'fav-a'),
        result.current.actions.reorderFavorite('fav-a', null),
      ]);
    });
    await waitFor(() => {
      expect(mockFavoriteLibraryService.save).toHaveBeenCalledTimes(1);
    });
    expect(result.current.state.favorites.map((f) => f.id)).toEqual(['fav-a', 'fav-b', 'fav-c']);
    await act(async () => {
      finishFirstWrite();
      await reorders;
    });

    expect(result.current.state.favorites.map((f) => f.id)).toEqual(['fav-c', 'fav-b', 'fav-a']);
    expect(mockFavoriteLibraryService.save.mock.calls).toEqual([
      [{ order: ['fav-c', 'fav-a', 'fav-b'] }],
      [{ order: ['fav-c', 'fav-b', 'fav-a'] }],
    ]);
  });

  it('does not persist a reorder that leaves the order as it is', async () => {
    const favA: StoredFavorite = {
      id: 'fav-a',
      name: 'Alpha',
      nodes: [],
      fonts: [],
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    };
    mockFavoriteLibraryService.load.mockResolvedValue({ favorites: [favA], skipped: 0, unreadable: [] } as never);

    const { result } = await renderController();

    await waitFor(() => {
      expect(result.current.state.favorites).toHaveLength(1);
    });

    mockFavoriteLibraryService.save.mockClear();

    await act(async () => {
      await result.current.actions.reorderFavorite('fav-a', 'fav-a');
      await result.current.actions.reorderFavorite('fav-a', null);
    });

    expect(mockFavoriteLibraryService.save).not.toHaveBeenCalled();
  });

  it('surfaces favorite library persistence errors', async () => {
    const rectangle = createRectangleItem({ id: 'favorite-error-rectangle' });
    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [rectangle],
      },
      session: {
        selectedNodeIds: [rectangle.id],
      },
    });
    mockFavoriteLibraryService.save.mockRejectedValue(new Error('quota nope'));

    const { result } = await renderController();


    let wasSaved = true;
    await act(async () => {
      wasSaved = await result.current.actions.saveSelectionAsFavorite();
    });

    expect(wasSaved).toBe(false);
    expect(result.current.state.favorites).toEqual([]);
    expect(result.current.state.errorMessage).toBe(
      'Failed to save favorite: quota nope',
    );
  });

  it('adds the shortcut listeners once, however often it renders, and again after a remount', async () => {
    const added = vi.spyOn(document, 'addEventListener');
    const removed = vi.spyOn(document, 'removeEventListener');
    const pasteListeners = (spy: typeof added) => spy.mock.calls.filter(([type]) => type === 'paste').length;
    const first = renderHook(
      ({ dialogOpen }) => useEditorUnderTest({ dialogOpen, fontsReady: true, getRendererHandle }),
      { initialProps: { dialogOpen: false } },
    );
    await waitFor(() => {
      expect(first.result.current.state.favoriteFontNames).not.toBeNull();
    });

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
    await renderController();
    expect(pasteListeners(added)).toBe(2);
  });

  it('suspends the shortcuts while a dialog of the app is open (#56)', async () => {
    const rectangleItem = createRectangleItem();
    resetEditorStore({
      document: { ...createDefaultProjectDocument(), nodes: [rectangleItem] },
      session: { selectedNodeIds: [rectangleItem.id] },
    });
    const { rerender, result } = renderHook(
      ({ dialogOpen }) => useEditorUnderTest({ dialogOpen, fontsReady: true, getRendererHandle }),
      { initialProps: { dialogOpen: true } },
    );
    await waitFor(() => {
      expect(result.current.state.favoriteFontNames).not.toBeNull();
    });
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
