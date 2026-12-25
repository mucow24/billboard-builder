// The App shell from start-up to storage, on the real stores, controllers and
// services: IndexedDB is fake-indexeddb, the Web Locks API a fake lock manager,
// and @pixi/react's Application a stub (see src/test/setup.ts). Pixels, PNG
// export and pointer gestures on the canvas are not covered here: the local e2e
// gate covers them.
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import App from './App';
import { useAppStatus } from './editor/actions/appStatus';
import { EDITOR_TAB_LOCK_NAME } from './app/editorTabLock';
import { BOOT_SHELL_ID } from './bootstrapShell';
import {
  createImageItem,
  createRectangleItem,
  createTextItem,
} from './editor/document/documentDefaults';
import type { DocumentFontReference } from './editor/document/documentTypes';
import { defaultCanvasPersistenceService } from './editor/persistence/canvasPersistenceService';
import { DocumentLibraryService, defaultDocumentLibraryService } from './editor/persistence/documentLibraryService';
import { EDITOR_DATABASE_NAME } from './editor/persistence/indexedDbEditorDatabase';
import {
  defaultUploadedFontPersistenceService,
  UploadedFontPersistenceService,
} from './editor/persistence/uploadedFontPersistenceService';
import { useEditorStore } from './editor/state/store';
import { loadBundledFontBytes } from './test/bundledFonts';
import { failStorage } from './test/fakeIndexedDb';
import { FakeLockManager } from './test/fakeWebLocks';
import {
  captureDownloads,
  deferred,
  documentWith,
  leafItems,
  readSavedCanvas,
  renderApp,
  setUpAppTests,
  startWith,
  storeSavedCanvas,
} from './test/renderApp';

const posterSans = {
  family: 'Poster Sans',
  sourceName: 'PosterSans-Regular.ttf',
  kind: 'uploaded',
} as const satisfies DocumentFontReference;

/** A saved canvas with text set in Poster Sans, an uploaded font. */
function canvasInPosterSans() {
  return {
    ...documentWith(createTextItem({ id: 'poster-text', fontFamily: posterSans.family })),
    fonts: [posterSans],
  };
}

/** Stores Poster Sans as an earlier visit's upload left it, with a real font file's bytes. */
async function storePosterSans() {
  await new UploadedFontPersistenceService().save(
    { ...posterSans, weight: '400', style: 'normal' },
    loadBundledFontBytes('Aldrich-Regular.ttf'),
  );
}

/** Waits until every bundled font has been registered: only then are missing fonts named. */
async function waitForFontsReady() {
  await waitFor(() => expect(document.querySelector('.app-shell')).toHaveAttribute('data-fonts-ready', 'true'));
}

describe('App startup', () => {
  setUpAppTests();

  it('says another tab has the editor in place of it, and starts by itself when that tab closes', async () => {
    const locks = new FakeLockManager();
    const previousLocks = navigator.locks;
    Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
    const bootShell = document.body.appendChild(document.createElement('div'));
    bootShell.id = BOOT_SHELL_ID;
    await storeSavedCanvas(documentWith(createRectangleItem({ id: 'stored' })));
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
      expect(screen.queryByRole('button', { name: 'Canvas' })).toBeNull();
      // Nothing is read while the other tab has the editor.
      expect(leafItems()).toEqual([]);

      closeOtherTab();

      expect(await screen.findByRole('button', { name: 'Canvas' })).toBeInTheDocument();
      expect(screen.queryByTestId('startup-notice')).toBeNull();
      expect(leafItems().map((item) => item.id)).toEqual(['stored']);
      await otherTab;
    } finally {
      bootShell.remove();
      Object.defineProperty(navigator, 'locks', { configurable: true, value: previousLocks });
    }
  });

  it('asks to close the other tabs while an older one blocks the database upgrade, and goes on once it closes', async () => {
    // A tab of an older build holds the database open at version 2, and does
    // not close it when a newer version asks.
    const olderTab = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(EDITOR_DATABASE_NAME, 2);
      request.onupgradeneeded = () => request.result.createObjectStore('canvas');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: "Close Billboard Builder's other tabs" }))
      .toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Canvas' })).toBeNull();

    olderTab.close();

    expect(await screen.findByRole('button', { name: 'Canvas' })).toBeInTheDocument();
    expect(screen.queryByTestId('startup-notice')).toBeNull();
    expect(useAppStatus.getState().databaseUpgradeBlocked).toBe(false);
  });

  it('restores the saved canvas on start', async () => {
    await storeSavedCanvas(documentWith(createRectangleItem({ id: 'stored-rectangle' })));

    const { user } = await renderApp();

    expect(leafItems().map((item) => item.id)).toEqual(['stored-rectangle']);
    await user.click(screen.getByRole('tab', { name: /^Layers/ }));
    expect(screen.getByRole('tab', { name: /^Layers/ })).toHaveTextContent('Layers1');
  });

  it('shows nothing, and stores nothing over the saved canvas, until it has been read', async () => {
    await storeSavedCanvas(documentWith(createRectangleItem({ id: 'stored-rectangle' })));
    const read = deferred();
    const load = defaultCanvasPersistenceService.load.bind(defaultCanvasPersistenceService);
    vi.spyOn(defaultCanvasPersistenceService, 'load').mockImplementationOnce(async (...args) => {
      await read.promise;
      return load(...args);
    });

    render(<App />);
    // Longer than the autosave delay.
    await act(() => new Promise((resolve) => setTimeout(resolve, 250)));

    expect(screen.queryByRole('button', { name: 'Canvas' })).toBeNull();
    expect((await readSavedCanvas())?.nodes.map((node) => node.id)).toEqual(['stored-rectangle']);

    read.resolve();

    expect(await screen.findByRole('button', { name: 'Canvas' })).toBeInTheDocument();
    expect(leafItems().map((item) => item.id)).toEqual(['stored-rectangle']);
  });
});

describe('App startup with uploaded fonts', () => {
  setUpAppTests();

  it('shows neither the editor nor a missing-font warning while the uploaded fonts of the saved canvas are restored', async () => {
    await storeSavedCanvas(canvasInPosterSans());
    await storePosterSans();
    const restored = deferred();
    const loadByReferences = defaultUploadedFontPersistenceService.loadByReferences.bind(
      defaultUploadedFontPersistenceService,
    );
    const restore = vi
      .spyOn(defaultUploadedFontPersistenceService, 'loadByReferences')
      .mockImplementationOnce(async (references) => {
        await restored.promise;
        return loadByReferences(references);
      });

    render(<App />);
    await waitFor(() => expect(restore).toHaveBeenCalled());
    // Startup waits for these fonts before it shows anything: nothing more happens meanwhile.
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));

    expect(screen.queryByRole('button', { name: 'Canvas' })).toBeNull();
    expect(screen.queryByText('Missing fonts')).toBeNull();

    restored.resolve();
    await screen.findByRole('button', { name: 'Canvas' });
  });

  it('draws the saved canvas in its restored uploaded font, with no missing-font warning', async () => {
    await storeSavedCanvas(canvasInPosterSans());
    await storePosterSans();

    await renderApp();
    await waitForFontsReady();

    expect(leafItems().map((item) => item.id)).toEqual(['poster-text']);
    expect(useEditorStore.getState().editor.session.availableFonts).toContainEqual({
      ...posterSans,
      weight: '400',
      style: 'normal',
    });
    expect(screen.queryByText('Missing fonts')).toBeNull();
  });

  it('names an uploaded font the saved canvas uses that this browser does not have', async () => {
    await storeSavedCanvas(canvasInPosterSans());

    await renderApp();
    await waitForFontsReady();

    const warning = (await screen.findByRole('heading', { name: 'Missing fonts' })).closest('section');
    expect(warning).toHaveTextContent('Poster Sans');
  });
});

describe('App autosave', () => {
  setUpAppTests();

  it('says beside the canvas name that it is stored in this browser', async () => {
    await renderApp();

    await waitFor(() => expect(screen.getByTestId('autosave-status')).toHaveAccessibleName('Stored in this browser'));
    expect(screen.queryByTestId('autosave-failed-banner')).not.toBeInTheDocument();
  });

  it('stores a change once the autosave delay has passed, and not before', async () => {
    await storeSavedCanvas(documentWith(createRectangleItem({ id: 'nudged', x: 100, y: 100 })));
    await renderApp();
    // What startup put in the editor is stored again first.
    await waitFor(() => expect(screen.getByTestId('autosave-status')).toHaveAccessibleName('Stored in this browser'));
    // Only the timers: fake-indexeddb completes requests on setImmediate. The
    // change is made through the store: user-event waits on timers of its own.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    act(() => {
      useEditorStore.getState().dispatch({ type: 'update_node', itemId: 'nudged', changes: { x: 101 } });
    });
    act(() => {
      vi.advanceTimersByTime(149);
    });

    expect((await readSavedCanvas())?.nodes[0]).toMatchObject({ x: 100 });
    expect(screen.getByTestId('autosave-status')).toHaveAccessibleName('Storing in this browser…');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    vi.useRealTimers();

    await waitFor(async () => expect((await readSavedCanvas())?.nodes[0]).toMatchObject({ x: 101 }));
    await waitFor(() => expect(screen.getByTestId('autosave-status')).toHaveAccessibleName('Stored in this browser'));
  });

  it('stores the latest canvas, image adjustments included, after edits', async () => {
    await renderApp();
    const image = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 40,
      originalHeight: 20,
    });
    image.adjustments = { brightness: 140, contrast: 20, tintColor: '#123456', tintStrength: 60, saturation: 140 };

    act(() => {
      useEditorStore.getState().dispatch({ type: 'insert_nodes', nodes: [createRectangleItem({ id: 'first' })] });
      useEditorStore.getState().dispatch({ type: 'insert_nodes', nodes: [image] });
    });

    await waitFor(async () => {
      const stored = await readSavedCanvas();
      expect(stored?.nodes.map((node) => node.id)).toEqual(['first', image.id]);
      expect(stored?.nodes[1]).toMatchObject({
        kind: 'image',
        adjustments: { brightness: 140, contrast: 20, tintColor: '#123456', tintStrength: 60, saturation: 140 },
      });
    });
  });

  it('shows a banner with Save to JSON while changes cannot be stored, until they can', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const save = failStorage('put', { key: 'current', error: new Error('The quota has been exceeded.') });
    const { user } = await renderApp();

    const banner = await screen.findByTestId('autosave-failed-banner');
    expect(banner).toHaveTextContent(
      'Changes could not be stored in this browser (The quota has been exceeded.), so a reload would lose them.',
    );
    expect(screen.getByTestId('autosave-status')).toHaveTextContent(/^Not stored in this browser$/);
    const downloads = captureDownloads();
    await user.click(within(banner).getByRole('button', { name: 'Save to JSON' }));
    expect(downloads.map((download) => download.fileName)).toEqual(['Untitled canvas.json']);

    save.mockRestore();
    act(() => {
      useEditorStore.getState().dispatch({ type: 'insert_nodes', nodes: [createRectangleItem({ id: 'kept' })] });
    });

    await waitFor(() => expect(screen.queryByTestId('autosave-failed-banner')).not.toBeInTheDocument());
    expect(screen.getByTestId('autosave-status')).toHaveAccessibleName('Stored in this browser');
    expect((await readSavedCanvas())?.nodes.map((node) => node.id)).toEqual(['kept']);
  });

  it('says autosave is off, and why, in a session that could not read the stored canvas', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await storeSavedCanvas(documentWith(createRectangleItem({ id: 'unread' })));
    const unreadable = failStorage('get', { key: 'current', error: new Error('Gone.') });
    await renderApp();

    expect(screen.getByTestId('autosave-status')).toHaveTextContent(/^Not stored in this browser$/);
    expect(screen.getByTestId('autosave-status')).toHaveAttribute('data-state', 'off');
    // Said, too: in a browser without IndexedDB this is how the user learns nothing is kept.
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The canvas stored in this browser could not be read (Gone.), so nothing is stored this session. Save to JSON to keep your work.',
    );

    act(() => {
      useEditorStore.getState().dispatch({ type: 'insert_nodes', nodes: [createRectangleItem({ id: 'not-stored' })] });
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 250)));
    unreadable.mockRestore();
    expect((await readSavedCanvas())?.nodes.map((node) => node.id)).toEqual(['unread']);
  });
});

describe('App while the library is busy or open', () => {
  setUpAppTests();

  it('ignores editing keys behind the busy overlay while a save to the library is under way', async () => {
    const { user } = await renderApp();
    startWith([createRectangleItem({ id: 'kept', x: 100, y: 100 })], ['kept']);
    const stored = deferred();
    const save = defaultDocumentLibraryService.save.bind(defaultDocumentLibraryService);
    vi.spyOn(defaultDocumentLibraryService, 'save').mockImplementationOnce(async (...args) => {
      await stored.promise;
      return save(...args);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(await screen.findByRole('button', { name: 'To library' }));

    await waitFor(() => expect(document.querySelector('.library-busy-overlay')).not.toBeNull());
    await user.keyboard('{ArrowRight}{Delete}{Control>}z{/Control}');
    expect(leafItems()).toEqual([expect.objectContaining({ id: 'kept', x: 100, y: 100 })]);

    stored.resolve();
    await waitFor(() => expect(document.querySelector('.library-busy-overlay')).toBeNull());
    expect((await new DocumentLibraryService().listEntries()).entries).toHaveLength(1);
    await user.keyboard('{ArrowRight}');
    expect(leafItems()[0]).toMatchObject({ x: 101 });
  });

  it('ignores editing keys while the library is open', async () => {
    const { user } = await renderApp();
    startWith([createRectangleItem({ id: 'kept', x: 100, y: 100 })], ['kept']);

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.click(screen.getByRole('button', { name: 'Load' }));
    await user.click(screen.getByRole('button', { name: 'From library...' }));
    await screen.findByRole('dialog');
    await user.keyboard('{ArrowRight}{Delete}');

    expect(leafItems()).toEqual([expect.objectContaining({ id: 'kept', x: 100, y: 100 })]);
  });
});
