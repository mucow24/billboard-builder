import { DEFAULT_CANVAS_NAME } from '../editor/document/documentDefaults';
import { serializeProjectDocument } from '../editor/document/documentSchema';
import { downloadBlob } from '../editor/io/download';
import { sanitizeBasename } from '../editor/io/filename';
import {
  readStoredWorkingCopy,
  setAsideWorkingCopy,
} from '../editor/persistence/indexedDbCanvasStore';
import { describeUnreadable } from '../editor/persistence/setAsideStore';
import { useEditorStore } from '../editor/state/store';

// The ways out of the error screen (`EditorErrorBoundary`). They use the
// editor store and storage only, never the editor's components, which may be
// what broke.

/**
 * Downloads the canvas as a project file: the document in the editor, or,
 * when that cannot be written out, the working copy exactly as it is stored.
 * Rejects when neither can be had.
 */
export async function downloadWorkingCopy(): Promise<void> {
  const { document } = useEditorStore.getState().editor;
  let text: string;
  let basename = DEFAULT_CANVAS_NAME;
  try {
    text = serializeProjectDocument(document);
    basename = sanitizeBasename(document.name, DEFAULT_CANVAS_NAME);
  } catch (error) {
    console.warn('The canvas in the editor could not be written out; downloading the stored one.', error);
    const raw = await readStoredWorkingCopy();
    if (raw === undefined) {
      throw new Error('No canvas is stored in this browser.');
    }
    text = typeof raw === 'string' ? raw : JSON.stringify(raw);
  }
  downloadBlob(new Blob([text], { type: 'application/json' }), `${basename}.json`);
}

/**
 * Start blank: sets the stored working copy aside, never deleting it (the
 * banner then offers Download and Discard), and reloads, so the editor starts
 * on a blank canvas. The editor is unmounted by now, and with it autosave, so
 * nothing writes the canvas back before the reload.
 */
export async function startBlank(error: unknown, reload: () => void): Promise<void> {
  await setAsideWorkingCopy(`The editor stopped working: ${describeUnreadable(error)}`);
  reload();
}
