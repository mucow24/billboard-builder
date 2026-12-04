// These tests intentionally mock the canvas surface and only cover App shell wiring.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import App from './App';
import { APP_CLIPBOARD_MIME_TYPE } from './app/clipboard';
import {
  createDefaultProjectDocument,
  createGroupNode,
  createImageItem,
  createRectangleItem,
  createTextItem,
} from './editor/document/documentDefaults';
import { collectLeafItems, DUPLICATE_ITEM_OFFSET } from './editor/document/sceneGraph';
import type { PersistedUploadedFont } from './editor/fonts';
import { useEditorStore } from './editor/state/store';
import { resetAppStatus, useAppStatus } from './app/appStatus';
import { EDITOR_TAB_LOCK_NAME } from './app/editorTabLock';
import { BOOT_SHELL_ID } from './bootstrapShell';
import { FakeLockManager } from './test/fakeWebLocks';
import { clearDocumentLibrary } from './test/documentLibrary';
import { resetEditorStore } from './test/editorStore';
import { settleRender } from './test/settleRender';

const {
  mockCanvasPersistenceService,
  mockImportImageFile,
  mockRegisterUploadedFontBytes,
  mockFavoriteLibraryService,
  mockUploadedFontPersistenceService,
} = vi.hoisted(() => ({
  mockCanvasPersistenceService: {
    load: vi.fn().mockResolvedValue(null),
    save: vi.fn().mockResolvedValue(undefined),
    loadDocumentId: vi.fn().mockResolvedValue(null),
  },
  mockImportImageFile: vi.fn(),
  mockRegisterUploadedFontBytes: vi.fn(),
  mockFavoriteLibraryService: {
    load: vi.fn(async () => ({ favorites: [], skipped: 0, unreadable: [] })),
    save: vi.fn(),
    setAside: vi.fn().mockResolvedValue(undefined),
  },
  mockUploadedFontPersistenceService: {
    clear: vi.fn().mockResolvedValue(undefined),
    loadByReferences: vi.fn().mockResolvedValue([]),
    pruneUnreferenced: vi.fn().mockResolvedValue(undefined),
    save: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('./editor/fonts', async () => {
  const actual =
    await vi.importActual<typeof import('./editor/fonts')>(
      './editor/fonts',
    );
  return {
    ...actual,
    loadBundledFonts: vi.fn(() => ({ first: Promise.resolve(), all: Promise.resolve([]) })),
    registerUploadedFontBytes: (...args: unknown[]) => mockRegisterUploadedFontBytes(...args),
  };
});


vi.mock('./editor/persistence/canvasPersistenceService', () => ({
  defaultCanvasPersistenceService: mockCanvasPersistenceService,
}));

vi.mock('./editor/persistence/favoriteLibraryService', () => ({
  defaultFavoriteLibraryService: mockFavoriteLibraryService,
}));

// No IndexedDB here: no font is starred.
vi.mock('./editor/persistence/favoriteFontsService', async (importActual) => ({
  ...(await importActual<typeof import('./editor/persistence/favoriteFontsService')>()),
  loadFavoriteFonts: async () => ({ fonts: [], complete: true, skipped: 0, unreadable: null }),
}));

vi.mock('./editor/persistence/uploadedFontPersistenceService', async () => {
  const actual =
    await vi.importActual<typeof import('./editor/persistence/uploadedFontPersistenceService')>(
      './editor/persistence/uploadedFontPersistenceService',
    );
  return {
    ...actual,
    defaultUploadedFontPersistenceService: mockUploadedFontPersistenceService,
  };
});

vi.mock('./editor/io/images', async () => {
  const actual =
    await vi.importActual<typeof import('./editor/io/images')>(
      './editor/io/images',
    );
  return {
    ...actual,
    importImageFile: mockImportImageFile,
  };
});

vi.mock('./editor/rendering/CanvasStage', () => ({
  CanvasStage: () => {
    const activeTool = useEditorStore((s) => s.editor.session.activeTool);
    const document = useEditorStore((s) => s.editor.document);
    return (
      <div>
        <div data-testid="mock-stage">
          Tool: {activeTool} / Items: {document.nodes.flatMap(collectLeafItems).length}
        </div>
      </div>
    );
  },
}));

function makeClipboardItem(file: File | null, type = file?.type ?? 'image/png'): DataTransferItem {
  return {
    kind: file ? 'file' : 'string',
    type,
    getAsFile: () => file,
  } as DataTransferItem;
}

function makeClipboardData({
  initialData = {},
  items = [],
  files = [],
}: {
  initialData?: Record<string, string>;
  items?: DataTransferItem[];
  files?: File[];
} = {}): DataTransfer {
  const data = new Map(Object.entries(initialData));

  return {
    items,
    files,
    getData: (type: string) => data.get(type) ?? '',
    setData: (type: string, value: string) => {
      data.set(type, value);
    },
  } as unknown as DataTransfer;
}

async function renderApp() {
  const ui = <App />;
  const view = render(ui);

  // The editor is rendered once startup has put the saved canvas in place.
  await screen.findByTestId('mock-stage');
  settleRender(view, ui);
}

describe('App shell', () => {
  beforeEach(async () => {
    await clearDocumentLibrary();
    mockCanvasPersistenceService.load.mockResolvedValue(null);
    mockCanvasPersistenceService.save.mockResolvedValue(undefined);
    mockImportImageFile.mockReset();
    mockRegisterUploadedFontBytes.mockReset();
    mockFavoriteLibraryService.load.mockResolvedValue({ favorites: [], skipped: 0, unreadable: [] });
    resetAppStatus();
    mockFavoriteLibraryService.save.mockReset().mockResolvedValue(undefined);
    mockUploadedFontPersistenceService.clear.mockReset();
    mockUploadedFontPersistenceService.loadByReferences.mockResolvedValue([]);
    mockUploadedFontPersistenceService.pruneUnreferenced.mockResolvedValue(undefined);
    mockUploadedFontPersistenceService.save.mockResolvedValue(undefined);
    resetEditorStore();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the top toolbar controls', async () => {
    await renderApp();

    expect(screen.getByRole('button', { name: /^Export/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Canvas' })).toBeInTheDocument();
  });

  it('switches into rectangle creation mode from the tool palette', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(screen.getByRole('button', { name: /Rect/ }));

    expect(screen.getByRole('button', { name: /Rect/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('mock-stage')).toHaveTextContent(
      'Tool: rectangle / Items: 0',
    );
  });

  it('says another tab has the editor in place of it, and starts by itself when that tab closes', async () => {
    const locks = new FakeLockManager();
    const previousLocks = navigator.locks;
    Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
    const bootShell = document.body.appendChild(document.createElement('div'));
    bootShell.id = BOOT_SHELL_ID;
    mockCanvasPersistenceService.load.mockClear();
    try {
      let closeOtherTab = () => {};
      const otherTab = locks.request(
        EDITOR_TAB_LOCK_NAME,
        () => new Promise<void>((resolve) => (closeOtherTab = resolve)),
      );

      render(<App />);

      expect(await screen.findByRole('heading', { name: 'Billboard Builder is open in another tab' }))
        .toBeInTheDocument();
      expect(document.getElementById(BOOT_SHELL_ID)).toBeNull();
      expect(screen.queryByTestId('mock-stage')).toBeNull();
      expect(mockCanvasPersistenceService.load).not.toHaveBeenCalled();

      closeOtherTab();

      expect(await screen.findByTestId('mock-stage')).toBeInTheDocument();
      expect(screen.queryByTestId('startup-notice')).toBeNull();
      await otherTab;
    } finally {
      bootShell.remove();
      Object.defineProperty(navigator, 'locks', { configurable: true, value: previousLocks });
    }
  });

  it('asks to close the other tabs while they block the database upgrade, and goes on when they are closed', async () => {
    useAppStatus.setState({ databaseUpgradeBlocked: true });

    render(<App />);

    expect(await screen.findByRole('heading', { name: "Close Billboard Builder's other tabs" }))
      .toBeInTheDocument();
    expect(screen.queryByTestId('mock-stage')).toBeNull();

    act(() => useAppStatus.setState({ databaseUpgradeBlocked: false }));

    expect(await screen.findByTestId('mock-stage')).toBeInTheDocument();
    expect(screen.queryByTestId('startup-notice')).toBeNull();
  });

  it('restores the persisted document on boot', async () => {
    const persistedDocument = createDefaultProjectDocument();
    persistedDocument.nodes = [createRectangleItem()];
    mockCanvasPersistenceService.load.mockResolvedValue(persistedDocument);

    await renderApp();

    await waitFor(() => {
      expect(screen.getByTestId('mock-stage')).toHaveTextContent('Items: 1');
    });
  });

  it('shows and dismisses the favorite-added status after successful saves', async () => {
    await renderApp();
    vi.useFakeTimers();
    const rectangle = createRectangleItem({ id: 'favorite-status-rectangle' });

    act(() => {
      useEditorStore.getState().loadDocument({
        ...createDefaultProjectDocument(),
        nodes: [rectangle],
      });
      useEditorStore.getState().selectSingleNode(rectangle.id);
    });

    // Shown once the favorite is stored.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save as favorite' }));
    });
    expect(screen.getByRole('status')).toHaveTextContent('Added to favorites');

    act(() => {
      vi.advanceTimersByTime(729);
    });
    expect(screen.getByRole('status')).not.toHaveClass('fading');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole('status')).toHaveTextContent('Added to favorites');
    expect(screen.getByRole('status')).toHaveClass('fading');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save as favorite' }));
    });
    expect(screen.getByRole('status')).toHaveTextContent('Added to favorites');
    expect(screen.getByRole('status')).not.toHaveClass('fading');

    act(() => {
      vi.advanceTimersByTime(729);
    });
    expect(screen.getByRole('status')).not.toHaveClass('fading');

    act(() => {
      vi.advanceTimersByTime(721);
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('does not show the favorite-added status when favorite persistence fails', async () => {
    mockFavoriteLibraryService.save.mockRejectedValue(new Error('quota nope'));
    await renderApp();
    const rectangle = createRectangleItem({ id: 'favorite-error-rectangle' });

    act(() => {
      useEditorStore.getState().loadDocument({
        ...createDefaultProjectDocument(),
        nodes: [rectangle],
      });
      useEditorStore.getState().selectSingleNode(rectangle.id);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save as favorite' }));
    });

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to save favorite: quota nope');
  });

  it('shows neither the editor nor a missing-font warning while uploaded font restoration is still pending', async () => {
    let resolveRestore: ((value: PersistedUploadedFont[]) => void) | undefined;
    const persistedDocument = createDefaultProjectDocument();
    persistedDocument.fonts = [
      {
        family: 'Poster Sans',
        sourceName: 'PosterSans-Regular.ttf',
        kind: 'uploaded',
      },
    ];
    persistedDocument.nodes = [
      createTextItem({
        id: 'persisted-text',
        fontFamily: 'Poster Sans',
      }),
    ];
    mockCanvasPersistenceService.load.mockResolvedValue(persistedDocument);
    mockUploadedFontPersistenceService.loadByReferences.mockReturnValue(
      new Promise((resolve) => {
        resolveRestore = resolve;
      }),
    );
    mockRegisterUploadedFontBytes.mockResolvedValue({
      family: 'Poster Sans',
      sourceName: 'PosterSans-Regular.ttf',
      weight: '400',
      style: 'normal',
      kind: 'uploaded',
    });

    render(<App />);

    await waitFor(() => {
      expect(mockUploadedFontPersistenceService.loadByReferences).toHaveBeenCalled();
    });

    // The saved canvas is shown only once its fonts are registered.
    expect(screen.queryByTestId('mock-stage')).not.toBeInTheDocument();

    if (resolveRestore) {
      resolveRestore([
        {
          family: 'Poster Sans',
          sourceName: 'PosterSans-Regular.ttf',
          weight: '400',
          style: 'normal',
          kind: 'uploaded',
          bytes: new Uint8Array([1, 2, 3]).buffer,
        },
      ]);
    }

    expect(await screen.findByTestId('mock-stage')).toHaveTextContent('Items: 1');
    expect(mockRegisterUploadedFontBytes).toHaveBeenCalled();
    expect(screen.queryByText('Missing fonts')).not.toBeInTheDocument();
  });

  it('persists the latest canvas snapshot after edits', async () => {
    await renderApp();

    await waitFor(() => {
      expect(mockCanvasPersistenceService.load).toHaveBeenCalled();
    });

    act(() => {
      useEditorStore.getState().dispatch({ type: 'add_node', item: createRectangleItem() });
    });

    await waitFor(() => {
      expect(mockCanvasPersistenceService.save).toHaveBeenCalled();
    });

    const latestSavedDocument = mockCanvasPersistenceService.save.mock.calls.at(-1)?.[0];
    expect(latestSavedDocument.nodes.flatMap(collectLeafItems)).toHaveLength(1);
  });


  it('says beside the canvas name that it is stored in this browser', async () => {
    await renderApp();

    await waitFor(() => expect(screen.getByTestId('autosave-status')).toHaveTextContent('Stored in this browser'));
    expect(screen.queryByTestId('autosave-failed-banner')).not.toBeInTheDocument();
  });

  it('shows a banner with Save to JSON while changes cannot be stored, until they can', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockCanvasPersistenceService.save.mockRejectedValue(new Error('The quota has been exceeded.'));
    await renderApp();

    const banner = await screen.findByTestId('autosave-failed-banner');
    expect(banner).toHaveTextContent(
      'Changes could not be stored in this browser (The quota has been exceeded.), so a reload would lose them.',
    );
    expect(within(banner).getByRole('button', { name: 'Save to JSON' })).toBeInTheDocument();
    expect(screen.getByTestId('autosave-status')).toHaveTextContent('Not stored in this browser');

    mockCanvasPersistenceService.save.mockResolvedValue(undefined);
    act(() => {
      useEditorStore.getState().dispatch({ type: 'add_node', item: createRectangleItem() });
    });

    await waitFor(() => expect(screen.queryByTestId('autosave-failed-banner')).not.toBeInTheDocument());
    expect(screen.getByTestId('autosave-status')).toHaveTextContent('Stored in this browser');
    vi.mocked(console.error).mockRestore();
  });

  it('says autosave is off, and why, in a session that could not read the stored canvas', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockCanvasPersistenceService.load.mockRejectedValue(new Error('Gone.'));
    await renderApp();

    expect(screen.getByTestId('autosave-status')).toHaveTextContent('Not stored in this browser');
    expect(screen.getByTestId('autosave-status')).toHaveAttribute('data-state', 'off');
    // Said, too: in a browser without IndexedDB this is how the user learns nothing is kept.
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The canvas stored in this browser could not be read (Gone.), so nothing is stored this session. Save to JSON to keep your work.',
    );
    vi.mocked(console.warn).mockRestore();
  });

  it('persists image adjustments in the latest autosaved canvas snapshot', async () => {
    await renderApp();

    await waitFor(() => {
      expect(mockCanvasPersistenceService.load).toHaveBeenCalled();
    });

    const imageItem = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 40,
      originalHeight: 20,
    });
    imageItem.adjustments = {
      brightness: 140,
      contrast: 20,
      tintColor: '#123456',
      tintStrength: 60,
    };

    act(() => {
      useEditorStore.getState().dispatch({ type: 'add_node', item: imageItem });
    });

    await waitFor(() => {
      const latestSavedDocument = mockCanvasPersistenceService.save.mock.calls.at(-1)?.[0];
      expect(latestSavedDocument.nodes.flatMap(collectLeafItems)[0]).toMatchObject({
        kind: 'image',
        adjustments: {
          brightness: 140,
          contrast: 20,
          tintColor: '#123456',
          tintStrength: 60,
        },
      });
    });
  });


  it('applies multi-selection opacity changes to every selected item', async () => {
    const first = createImageItem({
      src: 'data:image/png;base64,abc',
      mimeType: 'image/png',
      originalWidth: 20,
      originalHeight: 10,
    });
    first.id = 'first';
    first.opacity = 0.2;
    const second = createImageItem({
      x: 200,
      src: 'data:image/png;base64,abc',
      mimeType: 'image/png',
      originalWidth: 20,
      originalHeight: 10,
    });
    second.id = 'second';
    second.opacity = 0.8;

    resetEditorStore({
      document: { ...createDefaultProjectDocument(), nodes: [first, second] },
      session: {
        selectedNodeIds: [first.id, second.id],
      },
    });

    await renderApp();

    expect((await screen.findAllByText('Mixed')).length).toBeGreaterThan(0);
    const opacityInputs = await screen.findAllByLabelText('Opacity', { selector: 'input' });
    const opacityInput = opacityInputs.find((input) => !input.closest('[hidden]'));
    expect(opacityInput).toBeDefined();
    fireEvent.change(opacityInput as HTMLInputElement, { target: { value: '0.5' } });
    fireEvent.blur(opacityInput as HTMLInputElement);

    const updatedItems = useEditorStore.getState().editor.document.nodes.flatMap(collectLeafItems);
    expect(updatedItems.find((item) => item.id === first.id)?.opacity).toBe(0.5);
    expect(updatedItems.find((item) => item.id === second.id)?.opacity).toBe(0.5);
  });

  it('applies multi-selection nested shadow changes per item without copying sibling state', async () => {
    const first = createRectangleItem({
      id: 'shadow-first',
      shadow: {
        color: '#111111',
        blur: 2,
        offsetX: 3,
        offsetY: 4,
        opacity: 0.2,
      },
    });
    const second = createRectangleItem({
      id: 'shadow-second',
      x: 200,
      shadow: {
        color: '#222222',
        blur: 6,
        offsetX: 9,
        offsetY: 10,
        opacity: 0.8,
      },
    });

    resetEditorStore({
      document: { ...createDefaultProjectDocument(), nodes: [first, second] },
      session: {
        selectedNodeIds: [first.id, second.id],
      },
    });

    await renderApp();

    const shadowSection = screen.getByRole('button', { name: 'Shadow' }).closest('section');
    expect(shadowSection).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Shadow' }));

    fireEvent.change(within(shadowSection!).getByLabelText('Blur Radius'), {
      target: { value: '12' },
    });
    fireEvent.blur(within(shadowSection!).getByLabelText('Blur Radius'));

    const updatedItems = useEditorStore.getState().editor.document.nodes.flatMap(collectLeafItems);
    expect(updatedItems.find((item) => item.id === first.id)?.shadow).toEqual({
      ...first.shadow,
      blur: 12,
    });
    expect(updatedItems.find((item) => item.id === second.id)?.shadow).toEqual({
      ...second.shadow,
      blur: 12,
    });
  });

  it('supports global tool hotkeys', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.keyboard('t');
    expect(screen.getByRole('button', { name: /Text/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: /Select/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('copies, pastes, cuts, and duplicates the selected item with editor shortcuts', async () => {
    const user = userEvent.setup();
    const rectangleItem = createRectangleItem({ x: 40, y: 60 });
    const clipboardData = makeClipboardData();
    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [rectangleItem],
      },
      session: {
        selectedNodeIds: [rectangleItem.id],
      },
    });
    await renderApp();

    fireEvent.copy(document.body, {
      clipboardData,
    });
    expect(clipboardData.getData(APP_CLIPBOARD_MIME_TYPE)).not.toBe('');

    fireEvent.paste(document.body, {
      clipboardData,
    });

    let items = useEditorStore.getState().editor.document.nodes.flatMap(collectLeafItems);
    expect(items).toHaveLength(2);
    expect(items[1].x).toBe(rectangleItem.x + DUPLICATE_ITEM_OFFSET);
    expect(items[1].y).toBe(rectangleItem.y + DUPLICATE_ITEM_OFFSET);

    await user.keyboard('{Control>}d{/Control}');
    items = useEditorStore.getState().editor.document.nodes.flatMap(collectLeafItems);
    expect(items).toHaveLength(3);

    const cutItem = items[2];
    fireEvent.cut(document.body, {
      clipboardData,
    });
    expect(useEditorStore.getState().editor.document.nodes.flatMap(collectLeafItems)).toHaveLength(2);

    fireEvent.paste(document.body, {
      clipboardData,
    });
    items = useEditorStore.getState().editor.document.nodes.flatMap(collectLeafItems);
    expect(items).toHaveLength(3);
    expect(items[2].x).toBe(cutItem.x + DUPLICATE_ITEM_OFFSET);
    expect(items[2].y).toBe(cutItem.y + DUPLICATE_ITEM_OFFSET);
  });

  it('pastes clipboard images into the canvas through the shared import flow', async () => {
    const imageFile = new File(['image'], 'clipboard.png', { type: 'image/png' });
    mockImportImageFile.mockResolvedValue({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      width: 640,
      height: 320,
      sourceName: 'clipboard.png',
    });

    await renderApp();

    fireEvent.paste(document.body, {
      clipboardData: makeClipboardData({
        items: [makeClipboardItem(imageFile)],
      }),
    });

    await waitFor(() => {
      expect(mockImportImageFile).toHaveBeenCalledWith(imageFile);
    });

    const items = useEditorStore.getState().editor.document.nodes.flatMap(collectLeafItems);
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual(
      expect.objectContaining({
        kind: 'image',
        mimeType: 'image/png',
        name: 'clipboard.png',
        originalWidth: 640,
        originalHeight: 320,
      }),
    );
  });

  it('prefers the app clipboard payload over a stale system image when pasting app-copied content', async () => {
    const firstImageFile = new File(['image-a'], 'first-image.png', { type: 'image/png' });
    const secondImageFile = new File(['image-b'], 'second-image.png', { type: 'image/png' });
    const copiedItem = createRectangleItem({ x: 40, y: 60 });
    const clipboardData = makeClipboardData();

    mockImportImageFile
      .mockResolvedValueOnce({
        src: 'data:image/png;base64,AAA',
        mimeType: 'image/png',
        width: 640,
        height: 320,
        sourceName: 'first-image.png',
      })
      .mockResolvedValueOnce({
        src: 'data:image/png;base64,BBB',
        mimeType: 'image/png',
        width: 800,
        height: 400,
        sourceName: 'second-image.png',
      });

    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [copiedItem],
      },
      session: {
        selectedNodeIds: [copiedItem.id],
      },
    });

    await renderApp();

    fireEvent.paste(document.body, {
      clipboardData: makeClipboardData({
        items: [makeClipboardItem(firstImageFile)],
      }),
    });

    await waitFor(() => {
      expect(useEditorStore.getState().editor.document.nodes.flatMap(collectLeafItems)).toHaveLength(2);
    });

    fireEvent.copy(document.body, {
      clipboardData,
    });

    fireEvent.paste(document.body, {
      clipboardData: makeClipboardData({
        initialData: {
          [APP_CLIPBOARD_MIME_TYPE]: clipboardData.getData(APP_CLIPBOARD_MIME_TYPE),
        },
        items: [makeClipboardItem(secondImageFile)],
      }),
    });

    const items = useEditorStore.getState().editor.document.nodes.flatMap(collectLeafItems);
    expect(items).toHaveLength(3);
    expect(items[0]).toEqual(
      expect.objectContaining({
        kind: 'rectangle',
        id: copiedItem.id,
      }),
    );
    expect(items[1]).toEqual(
      expect.objectContaining({
        kind: 'image',
        name: 'first-image.png',
      }),
    );
    expect(items[2]).toEqual(
      expect.objectContaining({
        kind: 'image',
        name: 'first-image.png',
        originalWidth: 640,
        originalHeight: 320,
      }),
    );
    expect(mockImportImageFile).toHaveBeenCalledTimes(1);
  });



  it('nudges the selected item with arrow keys', async () => {
    const user = userEvent.setup();
    const rectangleItem = createRectangleItem({ x: 40, y: 60 });
    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [rectangleItem],
      },
      session: {
        selectedNodeIds: [rectangleItem.id],
      },
    });
    await renderApp();

    await user.keyboard('{ArrowRight}');
    expect(useEditorStore.getState().editor.document.nodes.flatMap(collectLeafItems)[0].x).toBe(41);

    await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
    expect(useEditorStore.getState().editor.document.nodes.flatMap(collectLeafItems)[0].y).toBe(65);
  });

  it('enables Group and the layer-order buttons as Ctrl+G and Ctrl+Up act on a group selected with its own child', async () => {
    const user = userEvent.setup();
    const child = createRectangleItem({ x: 0, y: 0 });
    const sibling = createRectangleItem({ x: 100, y: 0 });
    const group = createGroupNode([child, sibling], 'Outer');
    const loose = createRectangleItem({ x: 500, y: 0 });
    resetEditorStore({
      document: { ...createDefaultProjectDocument(), nodes: [group, loose] },
      // As a shift-click in Layers leaves it: the group and one of its children.
      session: { selectedNodeIds: [group.id, child.id] },
    });
    await renderApp();
    const topLevelIds = () => useEditorStore.getState().editor.document.nodes.map((node) => node.id);

    // The actions work on the group alone: reorder is on, and Group is off.
    expect(screen.getByRole('button', { name: /^Group/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Move up/ })).toBeEnabled();

    await user.keyboard('{Control>}g{/Control}');
    expect(topLevelIds()).toEqual([group.id, loose.id]);

    await user.keyboard('{Control>}{ArrowUp}{/Control}');
    expect(topLevelIds()).toEqual([loose.id, group.id]);
  });

  it('updates canvas size controls from the size menu', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.hover(await screen.findByRole('button', { name: 'Size' }));

    fireEvent.change(screen.getByLabelText('Canvas width'), {
      target: { value: '900' },
    });
    fireEvent.change(screen.getByLabelText('Canvas height'), {
      target: { value: '500' },
    });

    expect(useEditorStore.getState().editor.document.canvas.width).toBe(900);
    expect(useEditorStore.getState().editor.document.canvas.height).toBe(500);
  });

  it('shows a visible error when opening an invalid project file', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.click(screen.getByRole('button', { name: 'Load' }));
    await user.click(screen.getByRole('button', { name: 'From JSON...' }));

    const openInput = screen.getByTestId('project-open-input');
    const invalidFile = new File(['not valid json'], 'broken-project.json', {
      type: 'application/json',
    });
    // jsdom has no Blob.text().
    Object.defineProperty(invalidFile, 'text', {
      configurable: true,
      value: () => Promise.resolve('not valid json'),
    });

    fireEvent.change(openInput, {
      target: {
        files: [invalidFile],
      },
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Failed to open project: The file is not valid JSON.',
      );
    });
  });

  it('ignores empty image and font upload events', async () => {
    await renderApp();

    fireEvent.change(screen.getByTestId('image-upload-input'), {
      target: { files: [] },
    });
    fireEvent.change(screen.getByTestId('font-upload-input'), {
      target: { files: [] },
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(useEditorStore.getState().editor.document.nodes.flatMap(collectLeafItems)).toHaveLength(0);
    expect(useEditorStore.getState().editor.session.availableFonts).toEqual([]);
  });
});
