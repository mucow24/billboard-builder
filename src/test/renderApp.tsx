import { resetFavorites } from '../editor/actions/favorites';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, vi } from 'vitest';

import App from '../App';
import { resetAppStatus } from '../editor/actions/appStatus';
import { resetDocumentLibrarySession } from '../editor/actions/documentLibrarySession';
import { createDefaultProjectDocument } from '../editor/document/documentDefaults';
import type { CanvasNode, ProjectDocument } from '../editor/document/documentTypes';
import { collectLeafItems } from '../editor/document/sceneGraph';
import { CanvasPersistenceService } from '../editor/persistence/canvasPersistenceService';
import { useEditorStore } from '../editor/state/store';
import { resetEditorStore } from './editorStore';
import { freshIndexedDbPerTest } from './fakeIndexedDb';
import { settleRender } from './settleRender';

/**
 * Sets up a file of App-level tests: each test starts as the app does on a
 * first visit, with an empty IndexedDB and localStorage, a blank editor store
 * and app status, and no library session. Spies and stubbed globals are
 * restored after each test.
 */
export function setUpAppTests() {
  freshIndexedDbPerTest();

  beforeEach(() => {
    window.localStorage.clear();
    resetEditorStore();
    resetAppStatus();
    resetDocumentLibrarySession();
    resetFavorites();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
}

/** A file the app had the browser download. */
export interface Download {
  fileName: string;
  blob: Blob;
}

/**
 * Records what the app downloads from here on, in order. jsdom has no
 * `URL.createObjectURL`, and following a download link would be a navigation
 * it cannot do: these two stand in for the browser, and nothing of the app's.
 * Undone after the test (`setUpAppTests`).
 */
export function captureDownloads(): Download[] {
  const downloads: Download[] = [];
  const blobs = new Map<string, Blob>();
  class DownloadingURL extends URL {
    static createObjectURL(blob: Blob) {
      const url = `blob:download-${blobs.size}`;
      blobs.set(url, blob);
      return url;
    }

    static revokeObjectURL() {}
  }
  vi.stubGlobal('URL', DownloadingURL);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.href);
    if (blob) {
      downloads.push({ fileName: this.download, blob });
    }
  });
  return downloads;
}

/**
 * Renders the real `App` and waits until startup has shown the editor, with
 * its effects run (`settleRender`). Returns a user-event session for it.
 */
export async function renderApp() {
  const user = userEvent.setup();
  const ui = <App />;
  const view = render(ui);
  // The editor is rendered once startup has put the saved canvas in place.
  await screen.findByRole('button', { name: 'Canvas' });
  settleRender(view, ui);
  return { user, view };
}

/** A new document holding `nodes`. */
export function documentWith(...nodes: CanvasNode[]): ProjectDocument {
  return { ...createDefaultProjectDocument(), nodes };
}

/** Puts `nodes` in the running editor, with `selectedIds` selected, as opening a document would. */
export function startWith(nodes: CanvasNode[], selectedIds: string[] = []) {
  act(() => {
    useEditorStore.getState().loadDocument(documentWith(...nodes));
    useEditorStore.getState().dispatch({ type: 'select_nodes', nodeIds: selectedIds });
  });
}

/** The items on the canvas now, in document order. */
export function leafItems() {
  return useEditorStore.getState().editor.document.nodes.flatMap(collectLeafItems);
}

/** The ids of the top-level nodes now, bottom first. */
export function topLevelIds() {
  return useEditorStore.getState().editor.document.nodes.map((node) => node.id);
}

/**
 * Stores `document` as the saved canvas, the working copy of `documentId`, as
 * an earlier visit left it. Through a service of its own, so a spy on the
 * app's does not see it.
 */
export async function storeSavedCanvas(document: ProjectDocument, documentId = 'stored-canvas') {
  await new CanvasPersistenceService().save(document, documentId);
}

/** The saved canvas as IndexedDB holds it now, read past any spy on the app's service. */
export function readSavedCanvas(): Promise<ProjectDocument | null> {
  return new CanvasPersistenceService().load();
}

/** A promise, with the function that resolves it. */
export function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}
