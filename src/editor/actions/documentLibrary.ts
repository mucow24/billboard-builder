import { clearError, reportError, selectAutosaveEnabled, useAppStatus } from './appStatus';
import { autosaveWorkingCopy } from './autosave';
import {
  upsertLibraryEntry,
  useDocumentLibrarySession,
  type LeaveChoice,
  type LeaveRequest,
} from './documentLibrarySession';
import { getErrorMessage } from './errorUtils';
import { documentFontsLoading } from './exportFonts';
import { restoreUploadedFontsForReferences } from './uploadedFontPersistence';
import { whenBundledFamiliesSettled } from '../fonts/fontRegistry';
import { hasUnsavedChanges } from '../document/documentComparison';
import {
  createDefaultProjectDocument,
  DEFAULT_CANVAS_NAME,
} from '../document/documentDefaults';
import type { DocumentFontReference, ProjectDocument } from '../document/documentTypes';
import { sanitizeBasename } from '../io/filename';
import { downloadProject, readProjectFile } from '../io/projectFile';
import {
  defaultDocumentLibraryService,
  type DocumentLibraryEntry,
} from '../persistence/documentLibraryService';
import { useEditorStore } from '../state/store';

/*
 * The document library, as the editor uses it: saving the document in the
 * editor, reverting it, starting or opening another, and managing the saved
 * ones. After startup this module is the only writer of the library and of
 * `documentLibrarySession`.
 *
 * Unsaved changes are never dropped, or saved over the saved version, without
 * the user saying so: before another document takes the place of one that has
 * them, the user is asked whether to save them, discard them, or stay
 * (`leaveRequest`). If that save fails the switch is called off. Each of these
 * operations runs alone: while one is under way (`busy`) the others do
 * nothing, and the editor should take no input other than the answer to that
 * question.
 */

/**
 * The name for a copy of a document named `name`: "<name> Copy", or
 * "<name> Copy 2", "<name> Copy 3"... when the library already has that name.
 * A copy of a copy counts on from it, rather than getting "Copy Copy".
 */
export function nameForCopy(name: string, takenNames: Iterable<string>): string {
  const taken = new Set(takenNames);
  // Any case: copies made before the suffix was capitalized end in " copy".
  const base = name.replace(/ copy(?: \d+)?$/i, '');
  const first = `${base} Copy`;
  if (!taken.has(first)) {
    return first;
  }
  for (let index = 2; ; index++) {
    const candidate = `${first} ${index}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
}

/** Registers the stored uploaded fonts a document is about to need. Never fails. */
async function restoreUploadedFonts(references: DocumentFontReference[]) {
  try {
    await restoreUploadedFontsForReferences(references);
  } catch (error) {
    console.warn('Uploaded fonts of the document could not be restored.', error);
  }
}

/**
 * Puts another document in the editor, with a fresh undo history, and stores
 * it as the working copy. `isSavedVersion` says the document is exactly what
 * the library holds for `id`.
 */
async function putDocumentInEditor(document: ProjectDocument, id: string, isSavedVersion: boolean) {
  useDocumentLibrarySession.setState({ switching: true });
  useEditorStore.getState().loadDocument(document);
  const editorDocument = useEditorStore.getState().editor.document;
  useDocumentLibrarySession.setState({
    currentId: id,
    // The editor normalizes what it loads: keep that very object, so the
    // document compares as unchanged without a deep comparison.
    savedDocument: isSavedVersion ? editorDocument : null,
    switching: false,
  });

  // Not left to the autosave, which waits a moment: a reload right after the
  // switch would bring the previous document back. While autosave is off,
  // nothing is stored (`selectAutosaveEnabled`). A failure is recorded and
  // shown like any autosave's.
  if (!selectAutosaveEnabled(useAppStatus.getState())) {
    return;
  }
  await autosaveWorkingCopy(editorDocument, id);
}

/** Draws a small image of the canvas as it is shown now; null when it cannot be drawn. */
type CapturePreview = (document: ProjectDocument) => Promise<string | null>;

const noPreview: CapturePreview = () => Promise.resolve(null);
let capturePreview: CapturePreview = noPreview;
/** Settles the question put to the user (`leaveRequest`) while it waits for an answer. */
let answerLeave: ((choice: LeaveChoice) => void) | null = null;

/**
 * Starts what the library does while the editor is up, until the returned
 * function is called: it draws previews with `capture`, and lists the open
 * document under its current name, however that changes (typed, undone or
 * redone), from now on.
 */
export function startDocumentLibrary(capture: CapturePreview): () => void {
  capturePreview = capture;
  followDocumentName(useEditorStore.getState().editor.document.name);
  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    const { name } = state.editor.document;
    if (name !== previous.editor.document.name) {
      followDocumentName(name);
    }
  });
  return () => {
    unsubscribe();
    capturePreview = noPreview;
  };
}

/**
 * Renames the library entry of the open document to `name`. The name of the
 * open document is not part of its unsaved changes: the library lists it
 * under its current name at all times.
 */
function followDocumentName(name: string) {
  const session = useDocumentLibrarySession.getState();
  // Another document is being put in the editor: the editor store holds it
  // before `currentId` names it, and its name is not a new name for the entry
  // that `currentId` still names (`putDocumentInEditor`).
  if (session.switching) {
    return;
  }
  const currentEntry = session.entries.find((entry) => entry.id === session.currentId);
  if (!currentEntry || currentEntry.name === name) {
    return;
  }
  const renamedEntry = { ...currentEntry, name };
  useDocumentLibrarySession.setState((state) => ({
    entries: upsertLibraryEntry(state.entries, renamedEntry),
  }));
  defaultDocumentLibraryService.updateEntry(renamedEntry).catch((error: unknown) => {
    console.warn('The new name of the document could not be stored in the library.', error);
  });
}

/**
 * Asks the user what to do with the unsaved changes of the document that is
 * about to be replaced: the question is `leaveRequest` until it is answered
 * (`answerLeaveRequest`).
 */
function confirmLeave(request: LeaveRequest): Promise<LeaveChoice> {
  return new Promise<LeaveChoice>((resolve) => {
    answerLeave = resolve;
    useDocumentLibrarySession.setState({ leaveRequest: request });
  });
}

/** The user's answer to the question in `leaveRequest`. */
export function answerLeaveRequest(choice: LeaveChoice) {
  const answer = answerLeave;
  answerLeave = null;
  useDocumentLibrarySession.setState({ leaveRequest: null });
  answer?.(choice);
}

/**
 * Runs `operation` unless another one is under way, in which case it
 * resolves to `skipped`. Clears the app's error message as it begins.
 */
async function runExclusive<T>(skipped: T, operation: () => Promise<T>): Promise<T> {
  if (useDocumentLibrarySession.getState().busy) {
    return skipped;
  }
  useDocumentLibrarySession.setState({ busy: true });
  clearError();
  try {
    return await operation();
  } finally {
    useDocumentLibrarySession.setState({ busy: false });
  }
}

/**
 * Writes a saved version to the library and lists it. Without a preview
 * the library keeps the one it has. Rejects when it cannot be stored.
 */
async function storeInLibrary(
  entry: DocumentLibraryEntry,
  libraryDocument: ProjectDocument,
  preview: string | null,
): Promise<void> {
  await defaultDocumentLibraryService.save(entry, libraryDocument, preview);
  askToKeepStorage();
  useDocumentLibrarySession.setState((state) => ({
    entries: upsertLibraryEntry(state.entries, entry),
    previews: preview === null ? state.previews : { ...state.previews, [entry.id]: preview },
  }));
  // The entry is named as the save began. A name typed while it was under
  // way went to the entry before this one was stored over it, or, on a first
  // save, found no entry to go to: list the document under its name now.
  followDocumentName(useEditorStore.getState().editor.document.name);
}

/**
 * Asks the browser, once a session, to keep the site's storage rather than
 * clear it under pressure (plan decision 22), after the first library save
 * that worked. Nothing of ours is shown: Chromium decides silently, Firefox
 * asks the user, who has just chosen to keep something. A browser without the
 * request, or one that turns it down, changes nothing.
 *
 * It runs inside the save, whose failure is reported: nothing it does may
 * throw, not even a `persist` that throws at once or returns no promise (a
 * conforming one cannot, but a shim can).
 */
function askToKeepStorage() {
  if (useDocumentLibrarySession.getState().storageKeepAsked) {
    return;
  }
  useDocumentLibrarySession.setState({ storageKeepAsked: true });
  try {
    // Older browsers, and insecure origins, have no `navigator.storage`.
    const storage = (navigator as { storage?: Partial<StorageManager> }).storage;
    Promise.resolve(storage?.persist?.()).catch(() => {});
  } catch {
    // Not asked: the storage is kept as it would have been without the request.
  }
}

/** The fonts the editor has, which it corrects a document's references against. */
function availableFonts() {
  return useEditorStore.getState().editor.session.availableFonts;
}

/**
 * The preview of `saved`, the version about to be saved, as the editor shows
 * it. Null while a bundled font of it is loading (B43), when the canvas draws
 * a fallback: the save does not wait, and the preview is taken once the fonts
 * are in, if the editor still shows that version then.
 */
async function previewOfSaved(saved: ProjectDocument): Promise<string | null> {
  const loading = documentFontsLoading(saved);
  if (loading.length === 0) return capturePreview(saved);
  previewOnceIn(saved, loading).catch((error: unknown) => {
    console.warn('No preview could be drawn for the library.', error);
  });
  return null;
}

async function previewOnceIn(saved: ProjectDocument, loading: string[]): Promise<void> {
  await whenBundledFamiliesSettled(loading);
  // The canvas draws the text in its fonts first.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const id = useDocumentLibrarySession.getState().currentId;
  if (!showsSaved(id, saved)) return;
  const preview = await capturePreview(saved);
  // Asked again once it is drawn: a rename, a Delete or a newer save may
  // have come meanwhile, and then the preview is dropped (the next save takes
  // one). Only the preview is written, never the entry or the document.
  if (preview === null || !showsSaved(id, saved)) return;
  await defaultDocumentLibraryService.savePreview(id, preview);
  useDocumentLibrarySession.setState((state) => ({ previews: { ...state.previews, [id]: preview } }));
}

/**
 * Whether the editor shows `saved`, as it is saved, as listed document `id`
 * under the name it was saved with, with no library operation under way.
 * Checked and acted on in one turn, so that no operation starts in between.
 */
function showsSaved(id: string, saved: ProjectDocument): boolean {
  const session = useDocumentLibrarySession.getState();
  const shown = useEditorStore.getState().editor.document;
  return (
    !session.busy &&
    session.currentId === id &&
    session.savedDocument === saved &&
    session.entries.some((entry) => entry.id === id && entry.name === saved.name) &&
    !hasUnsavedChanges(shown, saved, availableFonts())
  );
}

/**
 * Saves the document in the editor to the library if it has unsaved
 * changes. False when it could not be saved; the reason is then shown.
 */
async function commitCurrentDocument(): Promise<boolean> {
  const editorDocument = useEditorStore.getState().editor.document;
  const session = useDocumentLibrarySession.getState();
  if (!hasUnsavedChanges(editorDocument, session.savedDocument, availableFonts())) {
    return true;
  }

  const existingEntry = session.entries.find((entry) => entry.id === session.currentId);
  // Without a new preview the library keeps the one it has.
  let preview: string | null = null;
  try {
    preview = await previewOfSaved(editorDocument);
  } catch (error) {
    console.warn('No preview could be drawn for the library.', error);
  }

  const now = Date.now();
  const entry: DocumentLibraryEntry = {
    id: session.currentId,
    name: editorDocument.name,
    createdAt: existingEntry?.createdAt ?? now,
    updatedAt: now,
    // A document saved for the first time is the open one, so it counts as opened now.
    openedAt: existingEntry ? existingEntry.openedAt : now,
    fonts: editorDocument.fonts,
  };
  try {
    await storeInLibrary(entry, editorDocument, preview);
  } catch (error) {
    reportError(
      `Failed to save "${editorDocument.name}" to the library: ${getErrorMessage(error, 'Unknown error.')}`,
    );
    return false;
  }
  useDocumentLibrarySession.setState({ savedDocument: editorDocument });
  return true;
}

/**
 * Settles what happens to the unsaved changes of the document in the
 * editor before another takes its place. True when it may be replaced:
 * nothing was unsaved, the user had it saved, or chose to discard it.
 * `forCopy` says a copy of the document is what takes its place.
 */
async function leaveCurrentDocument(forCopy = false): Promise<boolean> {
  const editorDocument = useEditorStore.getState().editor.document;
  const { savedDocument: saved } = useDocumentLibrarySession.getState();
  if (!hasUnsavedChanges(editorDocument, saved, availableFonts())) {
    return true;
  }
  const choice = await confirmLeave({
    documentName: editorDocument.name,
    neverSaved: saved === null,
    forCopy,
  });
  if (choice === 'cancel') {
    return false;
  }
  return choice === 'discard' || commitCurrentDocument();
}

/** Canvas > Save: stores the unsaved changes in the library. */
export function saveDocument(): Promise<boolean> {
  return runExclusive(false, commitCurrentDocument);
}

/**
 * Canvas > Revert: goes back to the saved version, keeping the current
 * name. It is one undoable step, so the reverted changes can be had back.
 */
export function revertDocument(): Promise<boolean> {
  return runExclusive(false, async () => {
    const { savedDocument: target } = useDocumentLibrarySession.getState();
    if (!target || !hasUnsavedChanges(useEditorStore.getState().editor.document, target, availableFonts())) {
      return false;
    }
    await restoreUploadedFonts(target.fonts);

    const { dispatch, editor } = useEditorStore.getState();
    dispatch({ type: 'replace_document', document: { ...target, name: editor.document.name } });
    return true;
  });
}

/** Canvas > New: starts a blank document, once the open one may be left. */
export function newDocument(): Promise<boolean> {
  return runExclusive(false, async () => {
    if (!(await leaveCurrentDocument())) {
      return false;
    }
    await putDocumentInEditor(createDefaultProjectDocument(), crypto.randomUUID(), false);
    return true;
  });
}

/** Opens a document from the library, once the open one may be left. */
export function openLibraryDocument(id: string): Promise<boolean> {
  return runExclusive(false, async () => {
    const session = useDocumentLibrarySession.getState();
    if (id === session.currentId) {
      return true;
    }
    const entry = session.entries.find((candidate) => candidate.id === id);
    if (!entry) {
      return false;
    }

    let libraryDocument: ProjectDocument | null;
    try {
      libraryDocument = await defaultDocumentLibraryService.loadDocument(entry);
    } catch (error) {
      reportError(
        `Failed to open "${entry.name}" from the library: ${getErrorMessage(error, 'Unknown error.')}`,
      );
      return false;
    }
    if (!libraryDocument) {
      reportError(`"${entry.name}" is no longer in the library.`);
      useDocumentLibrarySession.setState((state) => ({
        entries: state.entries.filter((candidate) => candidate.id !== id),
      }));
      // Take the entry out of storage too, or it is back after a reload.
      defaultDocumentLibraryService.remove(id).catch((error: unknown) => {
        console.warn('The entry of a missing library document could not be removed.', error);
      });
      return false;
    }

    if (!(await leaveCurrentDocument())) {
      return false;
    }
    await restoreUploadedFonts(libraryDocument.fonts);
    await putDocumentInEditor(libraryDocument, id, true);
    markOpened(id);
    return true;
  });
}

/**
 * Records that a library document was just opened, for sorting the library
 * by when each was last opened. Failing to store that is no reason to fail
 * the open: the document just keeps its earlier date after a reload.
 */
function markOpened(id: string) {
  const entry = useDocumentLibrarySession
    .getState()
    .entries.find((candidate) => candidate.id === id);
  if (!entry) {
    return;
  }
  const openedEntry = { ...entry, openedAt: Date.now() };
  useDocumentLibrarySession.setState((state) => ({
    entries: upsertLibraryEntry(state.entries, openedEntry),
  }));
  defaultDocumentLibraryService.updateEntry(openedEntry).catch((error: unknown) => {
    console.warn('When the document was opened could not be stored in the library.', error);
  });
}

/** Canvas > Load > From JSON: opens the file as a new document, once the open one may be left. */
export function importProjectFile(files: FileList | null): Promise<boolean> {
  const file = files?.[0];
  if (!file) {
    return Promise.resolve(false);
  }
  return runExclusive(false, async () => {
    let fileDocument: ProjectDocument;
    try {
      fileDocument = await readProjectFile(file);
    } catch (error) {
      reportError(`Failed to open project: ${getErrorMessage(error, 'Unknown error.')}`);
      return false;
    }

    if (!(await leaveCurrentDocument())) {
      return false;
    }
    await restoreUploadedFonts(fileDocument.fonts);
    await putDocumentInEditor(fileDocument, crypto.randomUUID(), false);
    return true;
  });
}

/** Renames a library document. The open one is renamed in the editor, which the library follows. */
export function renameLibraryDocument(id: string, name: string) {
  const session = useDocumentLibrarySession.getState();
  const entry = session.entries.find((candidate) => candidate.id === id);
  const nextName = name.trim();
  if (!entry || nextName.length === 0 || nextName === entry.name) {
    return;
  }
  clearError();
  if (id === session.currentId) {
    useEditorStore.getState().dispatch({ type: 'set_canvas_name', name: nextName });
    return;
  }
  const renamedEntry = { ...entry, name: nextName };
  useDocumentLibrarySession.setState((state) => ({
    entries: upsertLibraryEntry(state.entries, renamedEntry),
  }));
  defaultDocumentLibraryService.updateEntry(renamedEntry).catch((error: unknown) => {
    reportError(
      `Failed to rename "${entry.name}" in the library: ${getErrorMessage(error, 'Unknown error.')}`,
    );
  });
}

/**
 * Deletes a document from the library for good. Deleting the open one also
 * discards its working copy: the editor starts a blank document.
 */
export function deleteLibraryDocument(id: string): Promise<boolean> {
  return runExclusive(false, async () => {
    const entry = useDocumentLibrarySession
      .getState()
      .entries.find((candidate) => candidate.id === id);
    if (!entry) {
      return false;
    }
    try {
      await defaultDocumentLibraryService.remove(id);
    } catch (error) {
      reportError(
        `Failed to delete "${entry.name}" from the library: ${getErrorMessage(error, 'Unknown error.')}`,
      );
      return false;
    }
    useDocumentLibrarySession.setState((state) => {
      const remainingPreviews = { ...state.previews };
      delete remainingPreviews[id];
      return {
        entries: state.entries.filter((candidate) => candidate.id !== id),
        previews: remainingPreviews,
      };
    });
    if (id === useDocumentLibrarySession.getState().currentId) {
      await putDocumentInEditor(createDefaultProjectDocument(), crypto.randomUUID(), false);
    }
    return true;
  });
}

/**
 * Adds a copy of the saved version of a library document to the library,
 * with its preview, under a name of its own. The document in the editor
 * stays open.
 */
export function duplicateLibraryDocument(id: string): Promise<boolean> {
  return runExclusive(false, async () => {
    const session = useDocumentLibrarySession.getState();
    const entry = session.entries.find((candidate) => candidate.id === id);
    if (!entry) {
      return false;
    }
    try {
      const libraryDocument = await defaultDocumentLibraryService.loadDocument(entry);
      if (!libraryDocument) {
        throw new Error('It is no longer in the library.');
      }
      let preview = session.previews[id] ?? null;
      if (preview === null) {
        try {
          preview = (await defaultDocumentLibraryService.loadPreviews())[id] ?? null;
        } catch (error) {
          console.warn('The preview of the duplicated document could not be read.', error);
        }
      }

      const now = Date.now();
      const copy: DocumentLibraryEntry = {
        id: crypto.randomUUID(),
        name: nameForCopy(
          entry.name,
          session.entries.map((candidate) => candidate.name),
        ),
        createdAt: now,
        updatedAt: now,
        fonts: entry.fonts,
      };
      await storeInLibrary(copy, libraryDocument, preview);
      return true;
    } catch (error) {
      reportError(
        `Failed to duplicate "${entry.name}": ${getErrorMessage(error, 'Unknown error.')}`,
      );
      return false;
    }
  });
}

/**
 * Canvas > Make a copy: saves the document as it is in the editor, unsaved
 * changes included, to the library as a new document named after it, and
 * opens that copy. The original is first left like any other document:
 * the user is asked whether its unsaved changes go into it as well.
 */
export function copyDocument(): Promise<boolean> {
  return runExclusive(false, async () => {
    const source = useEditorStore.getState().editor.document;
    if (!(await leaveCurrentDocument(true))) {
      return false;
    }

    const session = useDocumentLibrarySession.getState();
    const copyDocumentContent: ProjectDocument = {
      ...source,
      // The name of the open document counts as taken even when the library
      // does not list it: a never-saved canvas named "X Copy" is not in
      // `entries`, and its copy would otherwise get that very name back.
      name: nameForCopy(source.name, [
        source.name,
        ...session.entries.map((candidate) => candidate.name),
      ]),
    };
    // The preview of the original is the copy's too when the library holds
    // exactly this document, as it does right after the user answered Save.
    // Not while a font of it is loading: that save took no new preview (B43).
    let preview: string | null =
      session.savedDocument === source && documentFontsLoading(source).length === 0
        ? (session.previews[session.currentId] ?? null)
        : null;
    if (preview === null) {
      try {
        preview = await previewOfSaved(copyDocumentContent);
      } catch (error) {
        console.warn('No preview could be drawn for the library.', error);
      }
    }

    const now = Date.now();
    const copy: DocumentLibraryEntry = {
      id: crypto.randomUUID(),
      name: copyDocumentContent.name,
      createdAt: now,
      updatedAt: now,
      // The copy is opened in the editor right away.
      openedAt: now,
      fonts: copyDocumentContent.fonts,
    };
    try {
      await storeInLibrary(copy, copyDocumentContent, preview);
    } catch (error) {
      reportError(
        `Failed to make a copy of "${source.name}": ${getErrorMessage(error, 'Unknown error.')}`,
      );
      return false;
    }
    await putDocumentInEditor(copyDocumentContent, copy.id, true);
    return true;
  });
}

/** Downloads the saved version of a library document as a JSON project file. */
export async function exportLibraryDocument(id: string): Promise<boolean> {
  const entry = useDocumentLibrarySession
    .getState()
    .entries.find((candidate) => candidate.id === id);
  if (!entry) {
    return false;
  }
  clearError();
  try {
    const libraryDocument = await defaultDocumentLibraryService.loadDocument(entry);
    if (!libraryDocument) {
      throw new Error('It is no longer in the library.');
    }
    downloadProject(
      libraryDocument,
      `${sanitizeBasename(entry.name, DEFAULT_CANVAS_NAME)}.json`,
    );
    return true;
  } catch (error) {
    reportError(
      `Failed to export "${entry.name}": ${getErrorMessage(error, 'Unknown error.')}`,
    );
    return false;
  }
}

/**
 * Reads the preview images from storage, for the library dialog. They are
 * left out of startup, which would otherwise wait for every one of them.
 */
export async function loadLibraryPreviews(): Promise<void> {
  try {
    const storedPreviews = await defaultDocumentLibraryService.loadPreviews();
    useDocumentLibrarySession.setState((state) => ({
      previews: { ...state.previews, ...storedPreviews },
    }));
  } catch (error) {
    console.warn('The library previews could not be read.', error);
  }
}
