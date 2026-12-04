import type { ProjectDocument } from '../editor/document/documentTypes';
import { defaultCanvasPersistenceService } from '../editor/persistence/canvasPersistenceService';
import { useAppStatus } from './appStatus';
import { getErrorMessage } from './errorUtils';

// Changes and writes are numbered in the order they happen, so that the
// outcome of a write is recorded only if no later write has settled first.
let latest = 0;
let newestSettled = 0;

/** A change to the canvas waits to be stored. A failure stays shown until a write succeeds. */
export function markAutosavePending(): void {
  latest += 1;
  if (useAppStatus.getState().autosave.state !== 'failed') {
    useAppStatus.setState({ autosave: { state: 'pending' } });
  }
}

/**
 * Stores `document` as the working copy of the library document `documentId`,
 * and records how that went in `autosave` (appStatus): `stored` once it is,
 * unless another change is waiting by then, and `failed` when the write fails.
 * Never rejects: a failure is recorded, and shown as a banner with Save to
 * JSON until a later write succeeds.
 */
export async function autosaveWorkingCopy(document: ProjectDocument, documentId: string): Promise<void> {
  latest += 1;
  const write = latest;
  let failure: { reason: string } | null = null;
  try {
    await defaultCanvasPersistenceService.save(document, documentId);
  } catch (error) {
    console.error('The canvas could not be stored in this browser.', error);
    failure = { reason: getErrorMessage(error, 'Unknown error.') };
  }
  if (write < newestSettled) {
    return;
  }
  newestSettled = write;
  if (failure) {
    useAppStatus.setState({ autosave: { state: 'failed', reason: failure.reason } });
  } else {
    useAppStatus.setState({ autosave: { state: write === latest ? 'stored' : 'pending' } });
  }
}
