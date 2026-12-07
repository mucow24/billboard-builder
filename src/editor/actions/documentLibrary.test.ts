import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetAppStatus, useAppStatus } from './appStatus';
import * as library from './documentLibrary';
import { answerLeaveRequest, nameForCopy, startDocumentLibrary } from './documentLibrary';
import {
  resetDocumentLibrarySession,
  useDocumentLibrarySession,
  type LeaveChoice,
  type LeaveRequest,
} from './documentLibrarySession';
import { hasUnsavedChanges } from '../document/documentComparison';
import {
  createDefaultProjectDocument,
  createRectangleItem,
  createTextItem,
  DEFAULT_CANVAS_NAME,
} from '../document/documentDefaults';
import type { UploadedFont } from '../document/documentTypes';
import { noteBundledFontLoad } from '../fonts/fontRegistry';
import { selectCanUndo } from '../core/selectors';
import { collectLeafItems } from '../document/sceneGraph';
import { defaultCanvasPersistenceService } from '../persistence/canvasPersistenceService';
import { defaultDocumentLibraryService } from '../persistence/documentLibraryService';
import { useEditorStore } from '../state/store';
import { makeFileList } from '../../test/clipboard';
import {
  clearDocumentLibrary,
  LIBRARY_DOCUMENT,
  LIBRARY_ENTRY,
  LIBRARY_PREVIEW,
  removeStoredDocumentOnly,
} from '../../test/documentLibrary';
import { resetEditorStore } from '../../test/editorStore';
import { failStorage } from '../../test/fakeIndexedDb';

const { mockDownloadProject, mockReadProjectFile } = vi.hoisted(() => ({
  mockDownloadProject: vi.fn(),
  mockReadProjectFile: vi.fn(),
}));

vi.mock(import('../io/projectFile'), () => ({
  downloadProject: (...args: unknown[]) => mockDownloadProject(...args),
  readProjectFile: (...args: unknown[]) => mockReadProjectFile(...args),
}));

const capturePreview = vi.fn(async (): Promise<string | null> => 'data:image/png;base64,PREVIEW');
/** The user's answer when asked what to do with unsaved changes. "Save" unless a test says otherwise. */
const confirmLeave = vi.fn<(request: LeaveRequest) => Promise<LeaveChoice>>(async () => 'save');

/** What the library shows of itself: the session store, and whether the document in the editor differs from its saved version. */
function libraryState() {
  const session = useDocumentLibrarySession.getState();
  const unsaved = hasUnsavedChanges(
    editorDocument(),
    session.savedDocument,
    useEditorStore.getState().editor.session.availableFonts,
  );
  return {
    documentId: session.currentId,
    entries: session.entries,
    previews: session.previews,
    hasUnsavedChanges: unsaved,
    canRevert: unsaved && session.savedDocument !== null,
    busy: session.busy,
  };
}

/** The library's functions, and its state as it is when read. */
function libraryHarness() {
  return { result: { get current() { return { actions: library, state: libraryState() }; } } };
}

/** Answers each question put to the user (`leaveRequest`) with what `confirmLeave` resolves to. */
function answerLeaveRequestsWithConfirmLeave() {
  return useDocumentLibrarySession.subscribe((state, previous) => {
    if (state.leaveRequest && state.leaveRequest !== previous.leaveRequest) {
      confirmLeave(state.leaveRequest).then(answerLeaveRequest, () => {});
    }
  });
}

/** What the app's error surface shows. */
function errorMessage() {
  return useAppStatus.getState().errorMessage;
}

function editorDocument() {
  return useEditorStore.getState().editor.document;
}

function itemIds() {
  return editorDocument().nodes.flatMap(collectLeafItems).map((item) => item.id);
}

function addRectangle(id: string) {
  act(() => {
    useEditorStore.getState().dispatch({ type: 'insert_nodes', nodes: [createRectangleItem({ id })] });
  });
}

function renameCanvas(name: string) {
  act(() => {
    useEditorStore.getState().dispatch({ type: 'set_canvas_name', name });
  });
}


type Controller = ReturnType<typeof libraryHarness>['result'];

async function save(result: Controller) {
  let saved = false;
  await act(async () => {
    saved = await result.current.actions.saveDocument();
  });
  return saved;
}

describe('documentLibrary', () => {
  let stops: Array<() => void> = [];

  beforeEach(async () => {
    await clearDocumentLibrary();
    resetEditorStore();
    resetAppStatus();
    capturePreview.mockClear();
    capturePreview.mockResolvedValue('data:image/png;base64,PREVIEW');
    confirmLeave.mockReset();
    confirmLeave.mockResolvedValue('save');
    mockDownloadProject.mockReset();
    mockReadProjectFile.mockReset();
    // As the editor does when it mounts.
    stops = [startDocumentLibrary(capturePreview), answerLeaveRequestsWithConfirmLeave()];
  });

  afterEach(() => {
    stops.forEach((stop) => stop());
    vi.restoreAllMocks();
  });

  describe('unsaved changes', () => {
    it('reports none for a blank canvas that was never saved', () => {
      const { result } = libraryHarness();

      expect(result.current.state.hasUnsavedChanges).toBe(false);
      expect(result.current.state.canRevert).toBe(false);
      expect(result.current.state.entries).toEqual([]);
    });

    it('reports them once a canvas that was never saved has something on it, with nothing to revert to', () => {
      const { result } = libraryHarness();

      addRectangle('first');

      expect(result.current.state.hasUnsavedChanges).toBe(true);
      expect(result.current.state.canRevert).toBe(false);
    });

    it('clears them on save and reports them again on the next change', async () => {
      const { result } = libraryHarness();
      addRectangle('first');

      expect(await save(result)).toBe(true);

      expect(result.current.state.hasUnsavedChanges).toBe(false);
      expect(result.current.state.canRevert).toBe(false);

      addRectangle('second');

      expect(result.current.state.hasUnsavedChanges).toBe(true);
      expect(result.current.state.canRevert).toBe(true);
    });

    it('clears them when the change is undone back to the saved version', async () => {
      const { result } = libraryHarness();
      addRectangle('first');
      await save(result);
      addRectangle('second');

      act(() => {
        useEditorStore.getState().undo();
      });

      expect(result.current.state.hasUnsavedChanges).toBe(false);
    });
  });

  describe('saving', () => {
    it('puts the document in the library with its name, a preview and its fonts', async () => {
      const { result } = libraryHarness();
      renameCanvas('Poster');
      addRectangle('first');

      await save(result);

      const [entry] = result.current.state.entries;
      expect(entry).toMatchObject({
        id: result.current.state.documentId,
        name: 'Poster',
        fonts: [],
      });
      expect(result.current.state.previews).toEqual({ [entry.id]: 'data:image/png;base64,PREVIEW' });
      await expect(defaultDocumentLibraryService.loadPreviews()).resolves.toEqual({
        [entry.id]: 'data:image/png;base64,PREVIEW',
      });
      expect(capturePreview).toHaveBeenCalledWith(editorDocument());
      const stored = await defaultDocumentLibraryService.loadDocument(entry);
      expect(stored?.nodes.flatMap(collectLeafItems).map((item) => item.id)).toEqual(['first']);
    });

    it('does nothing when there are no unsaved changes', async () => {
      const { result } = libraryHarness();
      const saveToLibrary = vi.spyOn(defaultDocumentLibraryService, 'save');

      expect(await save(result)).toBe(true);

      expect(saveToLibrary).not.toHaveBeenCalled();
      expect(result.current.state.entries).toEqual([]);
    });

    it('keeps the creation and opening dates and updates the saved date on a later save', async () => {
      const now = vi.spyOn(Date, 'now');
      const { result } = libraryHarness();
      addRectangle('first');
      now.mockReturnValue(1_000);
      await save(result);

      addRectangle('second');
      now.mockReturnValue(2_000);
      await save(result);

      expect(result.current.state.entries).toHaveLength(1);
      // A document saved for the first time is the open one: it counts as opened then.
      expect(result.current.state.entries[0]).toMatchObject({
        createdAt: 1_000,
        updatedAt: 2_000,
        openedAt: 1_000,
      });
    });

    it('saves without a preview when none can be drawn, keeping an earlier one', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { result } = libraryHarness();
      addRectangle('first');
      const id = result.current.state.documentId;
      capturePreview.mockResolvedValueOnce(null);
      await save(result);
      expect(result.current.state.entries).toHaveLength(1);
      expect(result.current.state.previews).toEqual({});

      addRectangle('second');
      await save(result);
      expect(result.current.state.previews[id]).toBe('data:image/png;base64,PREVIEW');

      addRectangle('third');
      capturePreview.mockRejectedValueOnce(new Error('context lost'));
      expect(await save(result)).toBe(true);
      expect(result.current.state.previews[id]).toBe('data:image/png;base64,PREVIEW');
      await expect(defaultDocumentLibraryService.loadPreviews()).resolves.toEqual({
        [id]: 'data:image/png;base64,PREVIEW',
      });
    });

    it('keeps the changes unsaved and says why when the library cannot be written', async () => {
      const { result } = libraryHarness();
      renameCanvas('Poster');
      addRectangle('first');
      failStorage('put', { key: LIBRARY_DOCUMENT, times: 1, error: new Error('disk full') });

      expect(await save(result)).toBe(false);

      expect(result.current.state.hasUnsavedChanges).toBe(true);
      expect(result.current.state.entries).toEqual([]);
      expect(errorMessage()).toEqual(
        'Failed to save "Poster" to the library: disk full',
      );
    });

    // Decision 22: the browser is asked to keep the site's storage once, after
    // the first save that worked, and nothing of ours is shown. Chromium
    // decides silently; Firefox asks the user, who has just chosen to keep
    // something.
    describe('asking the browser to keep the storage', () => {
      const persist = vi.fn(async () => true);

      beforeEach(() => {
        persist.mockClear();
        Object.defineProperty(navigator, 'storage', { value: { persist }, configurable: true });
      });

      afterEach(() => {
        Reflect.deleteProperty(navigator, 'storage');
      });

      it('asks once, after the first save that worked', async () => {
        const { result } = libraryHarness();
        addRectangle('first');
        failStorage('put', { key: LIBRARY_DOCUMENT, times: 1, error: new Error('disk full') });

        expect(await save(result)).toBe(false);
        expect(persist).not.toHaveBeenCalled();

        expect(await save(result)).toBe(true);
        expect(persist).toHaveBeenCalledTimes(1);

        addRectangle('second');
        expect(await save(result)).toBe(true);
        expect(persist).toHaveBeenCalledTimes(1);
      });

      it('saves as before where the browser has no such request, or turns it down', async () => {
        const { result } = libraryHarness();
        persist.mockRejectedValueOnce(new Error('not allowed'));
        addRectangle('first');

        expect(await save(result)).toBe(true);
        expect(persist).toHaveBeenCalledTimes(1);
        expect(errorMessage()).toBeNull();

        Reflect.deleteProperty(navigator, 'storage');
        resetDocumentLibrarySession();
        addRectangle('second');
        expect(await save(result)).toBe(true);
        expect(result.current.state.hasUnsavedChanges).toBe(false);
      });

      // A conforming `persist()` cannot throw (WebIDL turns that into a
      // rejected promise), but a shim can, or return no promise at all.
      it('saves as before where the request throws at once, or returns no promise', async () => {
        const { result } = libraryHarness();
        persist.mockImplementationOnce(() => {
          throw new Error('not a conforming persist()');
        });
        addRectangle('first');

        expect(await save(result)).toBe(true);
        expect(persist).toHaveBeenCalledTimes(1);
        expect(errorMessage()).toBeNull();
        expect(result.current.state.hasUnsavedChanges).toBe(false);

        resetDocumentLibrarySession();
        persist.mockImplementationOnce(() => true as unknown as Promise<boolean>);
        addRectangle('second');
        expect(await save(result)).toBe(true);
        expect(persist).toHaveBeenCalledTimes(2);
        expect(errorMessage()).toBeNull();
        expect(result.current.state.hasUnsavedChanges).toBe(false);
      });
    });

    it('is busy while the save is under way and ignores a second request meanwhile', async () => {
      const { result } = libraryHarness();
      addRectangle('first');
      let finishPreview: (preview: string) => void = () => {};
      capturePreview.mockReturnValueOnce(
        new Promise<string | null>((resolve) => {
          finishPreview = resolve;
        }),
      );

      let first: Promise<boolean> = Promise.resolve(false);
      let second: Promise<boolean> = Promise.resolve(true);
      act(() => {
        first = result.current.actions.saveDocument();
        second = result.current.actions.newDocument();
      });

      expect(result.current.state.busy).toBe(true);
      await expect(second).resolves.toBe(false);

      await act(async () => {
        finishPreview('data:image/png;base64,LATE');
        await first;
      });

      expect(result.current.state.busy).toBe(false);
      expect(itemIds()).toEqual(['first']);
      expect(Object.values(result.current.state.previews)).toEqual(['data:image/png;base64,LATE']);
    });
  });

  describe('renaming', () => {
    it('does not count a new name as an unsaved change, and lists the document under it at once', async () => {
      const { result } = libraryHarness();
      renameCanvas('Before');
      addRectangle('first');
      await save(result);

      renameCanvas('After');

      await waitFor(() => {
        expect(result.current.state.entries[0].name).toBe('After');
      });
      expect(result.current.state.hasUnsavedChanges).toBe(false);
      const [storedEntry] = (await defaultDocumentLibraryService.listEntries()).entries;
      expect(storedEntry.name).toBe('After');
    });

    /** Starts a save whose preview waits for the returned `finish`, so the test can act while it is under way. */
    function startSlowSave(result: Controller) {
      let finishPreview: (preview: string) => void = () => {};
      capturePreview.mockReturnValueOnce(
        new Promise<string | null>((resolve) => {
          finishPreview = resolve;
        }),
      );
      let saved: Promise<boolean> = Promise.resolve(false);
      act(() => {
        saved = result.current.actions.saveDocument();
      });
      return async () => {
        await act(async () => {
          finishPreview('data:image/png;base64,LATE');
          await saved;
        });
      };
    }

    it('lists the document under a name typed while a save of it was under way', async () => {
      const { result } = libraryHarness();
      renameCanvas('Before');
      addRectangle('first');
      await save(result);
      addRectangle('second');

      const finishSave = startSlowSave(result);
      renameCanvas('After');
      await finishSave();

      expect(result.current.state.entries.map((entry) => entry.name)).toEqual(['After']);
      await waitFor(async () => {
        const [storedEntry] = (await defaultDocumentLibraryService.listEntries()).entries;
        expect(storedEntry.name).toBe('After');
      });
    });

    it('lists a document saved for the first time under a name typed while the save was under way', async () => {
      const { result } = libraryHarness();
      renameCanvas('Before');
      addRectangle('first');

      const finishSave = startSlowSave(result);
      renameCanvas('After');
      await finishSave();

      expect(result.current.state.entries.map((entry) => entry.name)).toEqual(['After']);
      await waitFor(async () => {
        const [storedEntry] = (await defaultDocumentLibraryService.listEntries()).entries;
        expect(storedEntry.name).toBe('After');
      });
    });

    it('renames the open document in the editor when it is renamed in the library', async () => {
      const { result } = libraryHarness();
      addRectangle('first');
      await save(result);

      act(() => {
        result.current.actions.renameLibraryDocument(result.current.state.documentId, '  From the library  ');
      });

      expect(editorDocument().name).toBe('From the library');
      await waitFor(() => {
        expect(result.current.state.entries[0].name).toBe('From the library');
      });
    });

    it('renames another library document without touching the open one', async () => {
      const { result } = libraryHarness();
      renameCanvas('First');
      addRectangle('first');
      await act(async () => {
        await result.current.actions.newDocument();
      });
      const firstId = result.current.state.entries[0].id;

      act(() => {
        result.current.actions.renameLibraryDocument(firstId, 'Renamed');
        result.current.actions.renameLibraryDocument(firstId, '   ');
      });

      expect(result.current.state.entries[0].name).toBe('Renamed');
      expect(editorDocument().name).toBe(DEFAULT_CANVAS_NAME);
      const [storedEntry] = (await defaultDocumentLibraryService.listEntries()).entries;
      expect(storedEntry.name).toBe('Renamed');
    });
  });

  describe('reverting', () => {
    it('goes back to the saved version, keeps the current name, and can be undone', async () => {
      const { result } = libraryHarness();
      renameCanvas('Saved name');
      addRectangle('first');
      await save(result);
      addRectangle('second');
      renameCanvas('Later name');

      let reverted = false;
      await act(async () => {
        reverted = await result.current.actions.revertDocument();
      });

      expect(reverted).toBe(true);
      expect(itemIds()).toEqual(['first']);
      expect(editorDocument().name).toBe('Later name');
      expect(result.current.state.hasUnsavedChanges).toBe(false);
      expect(useEditorStore.getState().editor.session.selectedNodeIds).toEqual([]);

      act(() => {
        useEditorStore.getState().undo();
      });

      expect(itemIds()).toEqual(['first', 'second']);
      expect(result.current.state.hasUnsavedChanges).toBe(true);
    });

    it('does nothing for a document that was never saved', async () => {
      const { result } = libraryHarness();
      addRectangle('first');

      let reverted = true;
      await act(async () => {
        reverted = await result.current.actions.revertDocument();
      });

      expect(reverted).toBe(false);
      expect(itemIds()).toEqual(['first']);
    });
  });

  describe('starting a new document', () => {
    it('saves the open document to the library first when the user chooses to', async () => {
      const { result } = libraryHarness();
      renameCanvas('Poster');
      addRectangle('first');
      const posterId = result.current.state.documentId;

      await act(async () => {
        await result.current.actions.newDocument();
      });

      expect(itemIds()).toEqual([]);
      expect(editorDocument().name).toBe(DEFAULT_CANVAS_NAME);
      expect(result.current.state.documentId).not.toBe(posterId);
      expect(result.current.state.hasUnsavedChanges).toBe(false);
      expect(result.current.state.entries.map((entry) => entry.id)).toEqual([posterId]);
      expect(selectCanUndo(useEditorStore.getState().editor.history)).toBe(false);
    });

    // The autosave waits a moment after a change. A reload within that moment
    // used to bring the previous document back.
    it('stores the new document as the working copy before it is done', async () => {
      const saveWorkingCopy = vi.spyOn(defaultCanvasPersistenceService, 'save');
      const { result } = libraryHarness();
      addRectangle('first');

      await act(async () => {
        await result.current.actions.newDocument();
      });

      expect(saveWorkingCopy).toHaveBeenCalledExactlyOnceWith(
        editorDocument(),
        result.current.state.documentId,
      );
      expect(itemIds()).toEqual([]);
    });

    it('stores nothing as the working copy while autosave is off', async () => {
      resetAppStatus({ workingCopyReadFailed: true });
      const saveWorkingCopy = vi.spyOn(defaultCanvasPersistenceService, 'save');
      const { result } = libraryHarness();

      try {
        await act(async () => {
          await result.current.actions.newDocument();
        });
      } finally {
        resetAppStatus();
      }

      expect(saveWorkingCopy).not.toHaveBeenCalled();
    });

    it('adds nothing to the library for a blank canvas', async () => {
      const { result } = libraryHarness();

      await act(async () => {
        await result.current.actions.newDocument();
        await result.current.actions.newDocument();
      });

      expect(result.current.state.entries).toEqual([]);
    });

    it('stays on the open document when it cannot be saved', async () => {
      const { result } = libraryHarness();
      addRectangle('first');
      const openId = result.current.state.documentId;
      failStorage('put', { key: LIBRARY_DOCUMENT, times: 1, error: new Error('disk full') });

      let started = true;
      await act(async () => {
        started = await result.current.actions.newDocument();
      });

      expect(started).toBe(false);
      expect(itemIds()).toEqual(['first']);
      expect(result.current.state.documentId).toBe(openId);
      expect(errorMessage()).toEqual(expect.stringContaining('disk full'));
    });
  });

  describe('leaving a document with unsaved changes', () => {
    it('asks what to do with them, naming the document and saying whether it was ever saved', async () => {
      const { result } = libraryHarness();
      renameCanvas('Poster');
      addRectangle('first');

      await act(async () => {
        await result.current.actions.newDocument();
      });
      expect(confirmLeave).toHaveBeenLastCalledWith({
        documentName: 'Poster',
        neverSaved: true,
        forCopy: false,
      });

      await act(async () => {
        await result.current.actions.openLibraryDocument(result.current.state.entries[0].id);
      });
      addRectangle('second');
      await act(async () => {
        await result.current.actions.newDocument();
      });
      expect(confirmLeave).toHaveBeenLastCalledWith({
        documentName: 'Poster',
        neverSaved: false,
        forCopy: false,
      });
      expect(confirmLeave).toHaveBeenCalledTimes(2);
    });

    it('does not ask when nothing is unsaved', async () => {
      const { result } = libraryHarness();
      await act(async () => {
        await result.current.actions.newDocument();
      });
      addRectangle('first');
      await save(result);
      await act(async () => {
        await result.current.actions.newDocument();
      });

      expect(confirmLeave).not.toHaveBeenCalled();
      expect(itemIds()).toEqual([]);
    });

    // B20: once the fonts are in, the editor corrects the references of bold
    // Barlow text saved with a stale Barlow Black one (B4). That is no edit of
    // the user's, so leaving asks nothing.
    it('does not ask when only the font references the editor corrected differ', async () => {
      const { result } = libraryHarness();
      const font = (family: string, sourceName: string, weight: '400' | '700' = '400'): UploadedFont => ({
        family,
        sourceName,
        weight,
        style: 'normal',
        kind: 'bundled',
      });
      const barlow = font('Barlow', 'Barlow-Regular.ttf');
      const black = font('Barlow Black', 'Barlow-Black.ttf');
      act(() => {
        useEditorStore.getState().dispatch({
          type: 'load_document',
          document: {
            ...createDefaultProjectDocument(),
            nodes: [createTextItem({ id: 'text', fontFamily: 'Barlow', fontWeight: 'bold' })],
            fonts: [barlow, black].map(({ family, sourceName, kind }) => ({ family, sourceName, kind })),
          },
        });
      });
      await save(result);

      act(() => {
        useEditorStore.getState().dispatch({
          type: 'set_available_fonts',
          fonts: [barlow, font('Barlow', 'Barlow-Bold.ttf', '700'), black],
        });
      });
      expect(editorDocument().fonts.map((reference) => reference.family)).toEqual(['Barlow']);
      expect(result.current.state.hasUnsavedChanges).toBe(false);

      await act(async () => {
        await result.current.actions.newDocument();
      });
      expect(confirmLeave).not.toHaveBeenCalled();
    });

    it('drops the changes on Discard and leaves the saved version as it was', async () => {
      const { result } = libraryHarness();
      addRectangle('first');
      await save(result);
      const [savedEntry] = result.current.state.entries;
      addRectangle('unsaved');
      confirmLeave.mockResolvedValue('discard');
      const saveToLibrary = vi.spyOn(defaultDocumentLibraryService, 'save');

      let started = false;
      await act(async () => {
        started = await result.current.actions.newDocument();
      });

      expect(started).toBe(true);
      expect(itemIds()).toEqual([]);
      expect(saveToLibrary).not.toHaveBeenCalled();
      expect(result.current.state.entries).toEqual([savedEntry]);
      const stored = await defaultDocumentLibraryService.loadDocument(savedEntry);
      expect(stored?.nodes.flatMap(collectLeafItems).map((item) => item.id)).toEqual(['first']);
    });

    it('adds nothing to the library when a document that was never saved is discarded', async () => {
      const { result } = libraryHarness();
      addRectangle('scratch');
      confirmLeave.mockResolvedValue('discard');

      await act(async () => {
        await result.current.actions.newDocument();
      });

      expect(itemIds()).toEqual([]);
      expect(result.current.state.entries).toEqual([]);
    });

    it('stays on the document on Cancel, with its changes still unsaved', async () => {
      const { result } = libraryHarness();
      addRectangle('first');
      const openId = result.current.state.documentId;
      confirmLeave.mockResolvedValue('cancel');
      mockReadProjectFile.mockResolvedValue(createDefaultProjectDocument());

      let started = true;
      let imported = true;
      await act(async () => {
        started = await result.current.actions.newDocument();
        imported = await result.current.actions.importProjectFile(makeFileList(new File(['{}'], 'file.json')));
      });

      expect(started).toBe(false);
      expect(imported).toBe(false);
      expect(itemIds()).toEqual(['first']);
      expect(result.current.state.documentId).toBe(openId);
      expect(result.current.state.hasUnsavedChanges).toBe(true);
      expect(result.current.state.entries).toEqual([]);
      expect(errorMessage()).toBeNull();
    });

    // A library that cannot be written used to block New and Load for good.
    it('can still be left by discarding after a save has failed', async () => {
      const { result } = libraryHarness();
      addRectangle('first');
      failStorage('put', { key: LIBRARY_DOCUMENT, error: new Error('disk full') });

      let started = true;
      await act(async () => {
        started = await result.current.actions.newDocument();
      });
      expect(started).toBe(false);
      expect(itemIds()).toEqual(['first']);

      confirmLeave.mockResolvedValue('discard');
      await act(async () => {
        started = await result.current.actions.newDocument();
      });

      expect(started).toBe(true);
      expect(itemIds()).toEqual([]);
      expect(result.current.state.busy).toBe(false);
    });

    it('is busy while it waits for the answer', async () => {
      const { result } = libraryHarness();
      addRectangle('first');
      let answer: (choice: LeaveChoice) => void = () => {};
      confirmLeave.mockReturnValueOnce(
        new Promise<LeaveChoice>((resolve) => {
          answer = resolve;
        }),
      );

      let started: Promise<boolean> = Promise.resolve(false);
      act(() => {
        started = result.current.actions.newDocument();
      });
      expect(result.current.state.busy).toBe(true);
      expect(itemIds()).toEqual(['first']);

      await act(async () => {
        answer('discard');
        await started;
      });
      expect(result.current.state.busy).toBe(false);
      expect(itemIds()).toEqual([]);
    });
  });

  describe('previews', () => {
    it('are read from storage on request, as after a reload', async () => {
      const { result } = libraryHarness();
      addRectangle('first');
      await save(result);
      const id = result.current.state.documentId;
      act(() => {
        useDocumentLibrarySession.setState({ previews: {} });
      });
      expect(result.current.state.previews).toEqual({});

      await act(async () => {
        await result.current.actions.loadLibraryPreviews();
      });

      expect(result.current.state.previews).toEqual({ [id]: 'data:image/png;base64,PREVIEW' });
    });

    it('stay as they are when storage cannot be read', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { result } = libraryHarness();
      addRectangle('first');
      await save(result);
      failStorage('getAll', { key: LIBRARY_PREVIEW, times: 1, error: new Error('gone') });

      await act(async () => {
        await result.current.actions.loadLibraryPreviews();
      });

      expect(Object.values(result.current.state.previews)).toEqual(['data:image/png;base64,PREVIEW']);
    });

    // B43: drawn while a font of the document is loading, the preview would
    // show the text in a fallback until the next save.
    describe('of a document whose bundled font is still loading', () => {
      /** Puts text in the editor set in a bundled font still loading; returns what makes it arrive. */
      function addLateText(): () => Promise<void> {
        let finish!: () => void;
        noteBundledFontLoad(['Late Sans'], new Promise<void>((resolve) => (finish = resolve)));
        act(() => {
          useEditorStore.getState().dispatch({
            type: 'insert_nodes',
            nodes: [createTextItem({ id: 'late-text', text: 'Hello', fontFamily: 'Late Sans' })],
          });
        });
        return () => act(async () => finish());
      }
      const storedPreviews = () => defaultDocumentLibraryService.loadPreviews();
      const aTurn = () => new Promise((resolve) => setTimeout(resolve, 10));

      it('are taken once its fonts are in, and the save does not wait for them', async () => {
        const { result } = libraryHarness();
        const fontArrives = addLateText();

        expect(await save(result)).toBe(true);
        const id = result.current.state.documentId;
        expect(capturePreview).not.toHaveBeenCalled();
        expect(result.current.state.hasUnsavedChanges).toBe(false);

        await fontArrives();
        await waitFor(() => expect(result.current.state.previews).toEqual({ [id]: 'data:image/png;base64,PREVIEW' }));
        await expect(storedPreviews()).resolves.toEqual({ [id]: 'data:image/png;base64,PREVIEW' });
        expect(capturePreview).toHaveBeenCalledOnce();
      });

      it.each([
        ['a document changed since the save', async () => addRectangle('later')],
        ['another document', () => act(async () => void (await library.newDocument()))],
      ])('are not taken once the editor shows %s: the next save takes one', async (_, moveOn) => {
        const { result } = libraryHarness();
        const fontArrives = addLateText();
        expect(await save(result)).toBe(true);

        await moveOn();
        await fontArrives();
        await aTurn();
        expect(capturePreview).not.toHaveBeenCalled();
        expect(result.current.state.previews).toEqual({});
        await expect(storedPreviews()).resolves.toEqual({});
      });

      // Review of PR 288: the late preview wrote back the entry and the
      // document it had read before drawing, whatever happened meanwhile.
      describe('while the late preview is drawn', () => {
        /** Saves with the font held back, lets it arrive, and holds the drawing of the preview. */
        async function saveAndStartLatePreview(result: Controller) {
          let draw!: (preview: string) => void;
          capturePreview.mockReturnValueOnce(new Promise((resolve) => (draw = resolve)));
          const fontArrives = addLateText();
          expect(await save(result)).toBe(true);
          await fontArrives();
          await waitFor(() => expect(capturePreview).toHaveBeenCalledOnce());
          return async () => {
            await act(async () => draw('data:image/png;base64,STALE'));
            await aTurn();
          };
        }
        const storedEntries = async () => (await defaultDocumentLibraryService.listEntries()).entries;

        it('a rename of the document drops it, and the stored name stays the new one', async () => {
          const { result } = libraryHarness();
          const finishDrawing = await saveAndStartLatePreview(result);
          renameCanvas('Renamed');
          await finishDrawing();

          expect((await storedEntries()).map((entry) => entry.name)).toEqual(['Renamed']);
          await expect(storedPreviews()).resolves.toEqual({});
        });

        it('a Delete of the document drops it, and the document stays deleted', async () => {
          const { result } = libraryHarness();
          const finishDrawing = await saveAndStartLatePreview(result);
          await act(async () => void (await library.deleteLibraryDocument(result.current.state.documentId)));
          await finishDrawing();

          await expect(storedEntries()).resolves.toEqual([]);
          await expect(storedPreviews()).resolves.toEqual({});
        });

        it('a newer save drops it, and the newer version and its preview stay stored', async () => {
          const { result } = libraryHarness();
          const finishDrawing = await saveAndStartLatePreview(result);
          const id = result.current.state.documentId;
          addRectangle('newer');
          capturePreview.mockResolvedValueOnce('data:image/png;base64,NEWER');
          expect(await save(result)).toBe(true);
          await finishDrawing();

          const [entry] = await storedEntries();
          const stored = await defaultDocumentLibraryService.loadDocument(entry);
          expect(stored?.nodes.map((node) => node.id)).toContain('newer');
          await expect(storedPreviews()).resolves.toEqual({ [id]: 'data:image/png;base64,NEWER' });
        });
      });

      it('are taken for a copy made while the font loads, once it is in', async () => {
        const { result } = libraryHarness();
        const fontArrives = addLateText();
        await act(async () => void expect(await library.copyDocument()).toBe(true));
        const copyId = result.current.state.documentId;
        expect(capturePreview).not.toHaveBeenCalled();

        await fontArrives();
        await waitFor(() => expect(result.current.state.previews).toEqual({ [copyId]: 'data:image/png;base64,PREVIEW' }));
        await expect(storedPreviews()).resolves.toEqual({ [copyId]: 'data:image/png;base64,PREVIEW' });
      });
    });
  });

  describe('opening from the library', () => {
    async function createTwoDocuments(result: Controller) {
      renameCanvas('First');
      addRectangle('first');
      const firstId = result.current.state.documentId;
      await act(async () => {
        await result.current.actions.newDocument();
      });
      renameCanvas('Second');
      addRectangle('second');
      return { firstId, secondId: result.current.state.documentId };
    }

    it('saves the open document, then opens the other one with no unsaved changes', async () => {
      const { result } = libraryHarness();
      const { firstId, secondId } = await createTwoDocuments(result);

      let opened = false;
      await act(async () => {
        opened = await result.current.actions.openLibraryDocument(firstId);
      });

      expect(opened).toBe(true);
      expect(itemIds()).toEqual(['first']);
      expect(editorDocument().name).toBe('First');
      expect(result.current.state.documentId).toBe(firstId);
      expect(result.current.state.hasUnsavedChanges).toBe(false);
      expect(selectCanUndo(useEditorStore.getState().editor.history)).toBe(false);
      expect(result.current.state.entries.map((entry) => entry.id).sort()).toEqual(
        [firstId, secondId].sort(),
      );

      await act(async () => {
        await result.current.actions.openLibraryDocument(secondId);
      });
      expect(itemIds()).toEqual(['second']);
      expect(editorDocument().name).toBe('Second');
    });

    it('records when the document was opened, for sorting the library by it', async () => {
      const { result } = libraryHarness();
      const { firstId, secondId } = await createTwoDocuments(result);
      await save(result);
      const now = vi.spyOn(Date, 'now').mockReturnValue(9_000_000_000_000);

      await act(async () => {
        await result.current.actions.openLibraryDocument(firstId);
      });
      now.mockRestore();

      const openedAt = (id: string, entries: Array<{ id: string; openedAt?: number }>) =>
        entries.find((entry) => entry.id === id)?.openedAt;
      expect(openedAt(firstId, result.current.state.entries)).toBe(9_000_000_000_000);
      expect(openedAt(secondId, result.current.state.entries)).toBeLessThan(9_000_000_000_000);
      await waitFor(async () => {
        const stored = (await defaultDocumentLibraryService.listEntries()).entries;
        expect(openedAt(firstId, stored)).toBe(9_000_000_000_000);
      });
    });

    it('still opens the document when its date of opening cannot be stored', async () => {
      const { result } = libraryHarness();
      const { firstId } = await createTwoDocuments(result);
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      // Writing the entry first checks, in its transaction, that the document is there.
      failStorage('getKey', { key: LIBRARY_DOCUMENT, error: new Error('full') });

      let opened = false;
      await act(async () => {
        opened = await result.current.actions.openLibraryDocument(firstId);
      });

      expect(opened).toBe(true);
      expect(result.current.state.documentId).toBe(firstId);
      expect(errorMessage()).toBeNull();
    });

    it('leaves the names of both documents alone while switching', async () => {
      const { result } = libraryHarness();
      const { firstId, secondId } = await createTwoDocuments(result);

      await act(async () => {
        await result.current.actions.openLibraryDocument(firstId);
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      const names = Object.fromEntries(
        (await defaultDocumentLibraryService.listEntries()).entries.map((entry) => [entry.id, entry.name]),
      );
      expect(names).toEqual({ [firstId]: 'First', [secondId]: 'Second' });
    });

    it('has nothing to do for the document that is already open', async () => {
      const { result } = libraryHarness();
      addRectangle('first');
      await save(result);
      addRectangle('unsaved');

      let opened = false;
      await act(async () => {
        opened = await result.current.actions.openLibraryDocument(result.current.state.documentId);
      });

      expect(opened).toBe(true);
      expect(itemIds()).toEqual(['first', 'unsaved']);
      expect(result.current.state.hasUnsavedChanges).toBe(true);
    });

    it('stays on the open document and drops the entry when the document is gone from the library', async () => {
      const { result } = libraryHarness();
      const { firstId } = await createTwoDocuments(result);
      // Its entry is still stored, but the document behind it is not.
      await removeStoredDocumentOnly(firstId);

      let opened = true;
      await act(async () => {
        opened = await result.current.actions.openLibraryDocument(firstId);
      });

      expect(opened).toBe(false);
      expect(itemIds()).toEqual(['second']);
      expect(result.current.state.entries).toEqual([]);
      expect(errorMessage()).toEqual('"First" is no longer in the library.');
      // The entry is taken out of storage too, or it would be back after a reload.
      expect((await defaultDocumentLibraryService.listEntries()).entries).toEqual([]);
    });

    it('stays on the open document when the other one cannot be read', async () => {
      const { result } = libraryHarness();
      const { firstId } = await createTwoDocuments(result);
      failStorage('get', { key: LIBRARY_DOCUMENT, times: 1, error: new Error('corrupt') });

      let opened = true;
      await act(async () => {
        opened = await result.current.actions.openLibraryDocument(firstId);
      });

      expect(opened).toBe(false);
      expect(itemIds()).toEqual(['second']);
      expect(errorMessage()).toEqual(
        'Failed to open "First" from the library: corrupt',
      );
    });
  });

  describe('opening a JSON file', () => {
    it('saves the open document, then opens the file as a new document with unsaved changes', async () => {
      const { result } = libraryHarness();
      renameCanvas('Poster');
      addRectangle('first');
      const posterId = result.current.state.documentId;
      mockReadProjectFile.mockResolvedValue({
        ...createDefaultProjectDocument(),
        name: 'From a file',
        nodes: [createRectangleItem({ id: 'from-file' })],
      });

      let opened = false;
      await act(async () => {
        opened = await result.current.actions.importProjectFile(makeFileList(new File(['{}'], 'file.json')));
      });

      expect(opened).toBe(true);
      expect(itemIds()).toEqual(['from-file']);
      expect(result.current.state.documentId).not.toBe(posterId);
      expect(result.current.state.entries.map((entry) => entry.id)).toEqual([posterId]);
      // It is not in the library until it is saved or left.
      expect(result.current.state.hasUnsavedChanges).toBe(true);
      expect(result.current.state.canRevert).toBe(false);
    });

    it('changes nothing when the file cannot be read', async () => {
      const { result } = libraryHarness();
      addRectangle('first');
      mockReadProjectFile.mockRejectedValue(new Error('Broken project'));

      let opened = true;
      await act(async () => {
        opened = await result.current.actions.importProjectFile(makeFileList(new File(['x'], 'bad.json')));
      });

      expect(opened).toBe(false);
      expect(itemIds()).toEqual(['first']);
      expect(result.current.state.entries).toEqual([]);
      expect(errorMessage()).toEqual('Failed to open project: Broken project');
    });

    it('ignores an empty file selection', async () => {
      const { result } = libraryHarness();

      await expect(result.current.actions.importProjectFile(null)).resolves.toBe(false);
      expect(mockReadProjectFile).not.toHaveBeenCalled();
    });
  });

  describe('duplicating', () => {
    async function duplicate(result: Controller, id: string) {
      let duplicated = false;
      await act(async () => {
        duplicated = await result.current.actions.duplicateLibraryDocument(id);
      });
      return duplicated;
    }

    it('adds a copy of the saved version with its preview, newest first, and leaves the editor alone', async () => {
      const { result } = libraryHarness();
      renameCanvas('Poster');
      addRectangle('first');
      await save(result);
      addRectangle('unsaved');
      const originalId = result.current.state.documentId;
      // A later time than the save, so the copy is listed first.
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);

      expect(await duplicate(result, originalId)).toBe(true);

      const [copy, original] = result.current.state.entries;
      expect(original.id).toBe(originalId);
      expect(copy.id).not.toBe(originalId);
      expect(copy.name).toBe('Poster Copy');
      // The copy has not been opened.
      expect(copy.openedAt).toBeUndefined();
      expect(result.current.state.previews[copy.id]).toBe('data:image/png;base64,PREVIEW');
      const copied = await defaultDocumentLibraryService.loadDocument(copy);
      expect(copied?.name).toBe('Poster Copy');
      expect(copied?.nodes.flatMap(collectLeafItems).map((item) => item.id)).toEqual(['first']);
      // Still on the original, with its unsaved change.
      expect(result.current.state.documentId).toBe(originalId);
      expect(itemIds()).toEqual(['first', 'unsaved']);
      expect(result.current.state.hasUnsavedChanges).toBe(true);
      const stored = (await defaultDocumentLibraryService.listEntries()).entries;
      expect(stored.map((entry) => entry.name)).toEqual(['Poster Copy', 'Poster']);
    });

    it('copies the stored preview when it has not been read yet, as after a reload', async () => {
      const { result } = libraryHarness();
      addRectangle('first');
      await save(result);
      act(() => {
        useDocumentLibrarySession.setState({ previews: {} });
      });

      const originalId = result.current.state.documentId;
      await duplicate(result, originalId);

      const copyId = result.current.state.entries.find((entry) => entry.id !== originalId)!.id;
      expect(result.current.state.previews).toEqual({ [copyId]: 'data:image/png;base64,PREVIEW' });
      expect((await defaultDocumentLibraryService.loadPreviews())[copyId]).toBe(
        'data:image/png;base64,PREVIEW',
      );
    });

    it('says why when the copy cannot be stored, and adds nothing', async () => {
      const { result } = libraryHarness();
      renameCanvas('Poster');
      addRectangle('first');
      await save(result);
      failStorage('put', { key: LIBRARY_DOCUMENT, times: 1, error: new Error('full') });

      expect(await duplicate(result, result.current.state.documentId)).toBe(false);

      expect(result.current.state.entries).toHaveLength(1);
      expect(errorMessage()).toEqual('Failed to duplicate "Poster": full');
    });
  });

  describe('naming a copy', () => {
    it('adds "Copy", then numbers further copies, counting on from a copy of a copy', () => {
      expect(nameForCopy('Poster', ['Poster'])).toBe('Poster Copy');
      expect(nameForCopy('Poster', ['Poster', 'Poster Copy'])).toBe('Poster Copy 2');
      expect(nameForCopy('Poster', ['Poster Copy', 'Poster Copy 2'])).toBe('Poster Copy 3');
      expect(nameForCopy('Poster Copy', ['Poster', 'Poster Copy'])).toBe('Poster Copy 2');
      expect(nameForCopy('Poster Copy 2', ['Poster Copy', 'Poster Copy 2'])).toBe('Poster Copy 3');
    });

    it('counts on from a copy named with the earlier lowercase suffix', () => {
      expect(nameForCopy('Poster copy', ['Poster', 'Poster copy'])).toBe('Poster Copy');
      expect(nameForCopy('Poster copy 2', ['Poster Copy'])).toBe('Poster Copy 2');
    });
  });

  describe('making a copy', () => {
    async function makeCopy(result: Controller) {
      let copied = false;
      await act(async () => {
        copied = await result.current.actions.copyDocument();
      });
      return copied;
    }

    it('saves the canvas as a new library document named after it and opens that', async () => {
      const { result } = libraryHarness();
      renameCanvas('Poster');
      addRectangle('first');
      await save(result);
      const originalId = result.current.state.documentId;
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);
      const saveWorkingCopy = vi.spyOn(defaultCanvasPersistenceService, 'save');

      expect(await makeCopy(result)).toBe(true);

      expect(confirmLeave).not.toHaveBeenCalled();
      const copyId = result.current.state.documentId;
      expect(copyId).not.toBe(originalId);
      expect(editorDocument().name).toBe('Poster Copy');
      expect(itemIds()).toEqual(['first']);
      expect(result.current.state.hasUnsavedChanges).toBe(false);
      expect(result.current.state.entries.map((entry) => [entry.id, entry.name])).toEqual([
        [copyId, 'Poster Copy'],
        [originalId, 'Poster'],
      ]);
      // Opened in the editor as it was made.
      const [copyEntry] = result.current.state.entries;
      expect(copyEntry.openedAt).toBe(copyEntry.createdAt);
      expect(result.current.state.previews[copyId]).toBe('data:image/png;base64,PREVIEW');
      // The copy is the working copy now, so a reload opens it.
      expect(saveWorkingCopy).toHaveBeenLastCalledWith(editorDocument(), copyId);
      const stored = (await defaultDocumentLibraryService.listEntries()).entries;
      expect(stored.map((entry) => entry.name)).toEqual(['Poster Copy', 'Poster']);
    });

    it('numbers the copy when the library already has one', async () => {
      const { result } = libraryHarness();
      renameCanvas('Poster');
      addRectangle('first');
      await save(result);

      await makeCopy(result);
      expect(editorDocument().name).toBe('Poster Copy');
      await makeCopy(result);
      expect(editorDocument().name).toBe('Poster Copy 2');
      expect(result.current.state.entries).toHaveLength(3);
    });

    it('puts unsaved changes in the copy and, when the user discards them, not in the original', async () => {
      const { result } = libraryHarness();
      renameCanvas('Poster');
      addRectangle('first');
      await save(result);
      const original = result.current.state.entries[0];
      addRectangle('unsaved');
      confirmLeave.mockResolvedValue('discard');

      expect(await makeCopy(result)).toBe(true);

      expect(confirmLeave).toHaveBeenCalledExactlyOnceWith({
        documentName: 'Poster',
        neverSaved: false,
        forCopy: true,
      });
      expect(itemIds()).toEqual(['first', 'unsaved']);
      expect(result.current.state.hasUnsavedChanges).toBe(false);
      const storedOriginal = await defaultDocumentLibraryService.loadDocument(original);
      expect(storedOriginal?.nodes.flatMap(collectLeafItems).map((item) => item.id)).toEqual([
        'first',
      ]);
    });

    it('saves unsaved changes to the original too when the user says so', async () => {
      const { result } = libraryHarness();
      renameCanvas('Poster');
      addRectangle('first');

      expect(await makeCopy(result)).toBe(true);

      expect(confirmLeave).toHaveBeenCalledExactlyOnceWith({
        documentName: 'Poster',
        neverSaved: true,
        forCopy: true,
      });
      // One preview serves both: the copy reuses the one just drawn for the original.
      expect(capturePreview).toHaveBeenCalledOnce();
      expect(Object.values(result.current.state.previews)).toEqual([
        'data:image/png;base64,PREVIEW',
        'data:image/png;base64,PREVIEW',
      ]);
      expect(result.current.state.entries.map((entry) => entry.name).sort()).toEqual([
        'Poster',
        'Poster Copy',
      ]);
      expect(editorDocument().name).toBe('Poster Copy');
    });

    it('stays on the original when the user cancels', async () => {
      const { result } = libraryHarness();
      renameCanvas('Poster');
      addRectangle('first');
      const originalId = result.current.state.documentId;
      confirmLeave.mockResolvedValue('cancel');

      expect(await makeCopy(result)).toBe(false);

      expect(result.current.state.documentId).toBe(originalId);
      expect(editorDocument().name).toBe('Poster');
      expect(result.current.state.entries).toEqual([]);
    });

    it('says why when the copy cannot be stored, and stays on the original', async () => {
      const { result } = libraryHarness();
      renameCanvas('Poster');
      addRectangle('first');
      await save(result);
      const originalId = result.current.state.documentId;
      failStorage('put', { key: LIBRARY_DOCUMENT, times: 1, error: new Error('full') });

      expect(await makeCopy(result)).toBe(false);

      expect(result.current.state.documentId).toBe(originalId);
      expect(editorDocument().name).toBe('Poster');
      expect(result.current.state.entries).toHaveLength(1);
      expect(errorMessage()).toEqual('Failed to make a copy of "Poster": full');
    });
  });

  describe('deleting and exporting', () => {
    it('deletes another document from the library', async () => {
      const { result } = libraryHarness();
      addRectangle('first');
      const firstId = result.current.state.documentId;
      await act(async () => {
        await result.current.actions.newDocument();
      });
      addRectangle('second');

      await act(async () => {
        await result.current.actions.deleteLibraryDocument(firstId);
      });

      expect(result.current.state.entries).toEqual([]);
      expect(itemIds()).toEqual(['second']);
      expect((await defaultDocumentLibraryService.listEntries()).entries).toEqual([]);
      expect(result.current.state.previews).toEqual({});
    });

    it('starts a blank document when the open one is deleted, without saving it back', async () => {
      const { result } = libraryHarness();
      addRectangle('first');
      await save(result);
      addRectangle('unsaved');
      const deletedId = result.current.state.documentId;

      await act(async () => {
        await result.current.actions.deleteLibraryDocument(deletedId);
      });

      expect(itemIds()).toEqual([]);
      expect(result.current.state.documentId).not.toBe(deletedId);
      expect(result.current.state.entries).toEqual([]);
      expect(result.current.state.hasUnsavedChanges).toBe(false);
    });

    it('keeps the document when it cannot be deleted', async () => {
      const { result } = libraryHarness();
      renameCanvas('Poster');
      addRectangle('first');
      await save(result);
      failStorage('delete', { key: LIBRARY_ENTRY, times: 1, error: new Error('locked') });

      await act(async () => {
        await result.current.actions.deleteLibraryDocument(result.current.state.documentId);
      });

      expect(result.current.state.entries).toHaveLength(1);
      expect(itemIds()).toEqual(['first']);
      expect(errorMessage()).toEqual(
        'Failed to delete "Poster" from the library: locked',
      );
    });

    it('exports the saved version of a library document as JSON, named after it', async () => {
      const { result } = libraryHarness();
      renameCanvas('My: Poster');
      addRectangle('first');
      await save(result);
      addRectangle('unsaved');

      await act(async () => {
        await result.current.actions.exportLibraryDocument(result.current.state.documentId);
      });

      expect(mockDownloadProject).toHaveBeenCalledOnce();
      const [exported, fileName] = mockDownloadProject.mock.calls[0];
      expect(exported.name).toBe('My: Poster');
      expect(exported.nodes.flatMap(collectLeafItems).map((item: { id: string }) => item.id)).toEqual([
        'first',
      ]);
      expect(fileName).toMatch(/\.json$/);
    });
  });

  it('keeps the session in step with the editor: the saved version is the document in the editor', async () => {
    const { result } = libraryHarness();
    addRectangle('first');
    await save(result);

    expect(useDocumentLibrarySession.getState().savedDocument).toBe(editorDocument());
    expect(useDocumentLibrarySession.getState().currentId).toBe(result.current.state.documentId);
  });
});
