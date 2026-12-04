import { useEffect } from 'react';

import { reportFailure } from '../editor/actions/appStatus';
import { autosaveWorkingCopy, markAutosavePending } from '../editor/actions/autosave';
import type { ProjectDocument } from '../editor/document/documentTypes';

interface UseCanvasPersistenceArgs {
  document: ProjectDocument;
  /** The id of the library document `document` is the working copy of. */
  documentId: string;
  /**
   * False while autosave is off (`selectAutosaveEnabled`): nothing is
   * stored, not even when the page goes away.
   */
  enabled?: boolean;
}

/**
 * Autosaves the canvas shortly after every change, starting with the document
 * the editor mounts with. That must already be the saved canvas (see
 * `useEditorStartup`), or this would overwrite it.
 *
 * How each write went is recorded for the top bar and the banner
 * (`autosaveWorkingCopy`).
 *
 * This is the working copy, which survives a reload with its unsaved changes.
 * The library version of the document is a separate thing, written only by
 * `documentLibrary`.
 */
export function useCanvasPersistence({
  document,
  documentId,
  enabled = true,
}: UseCanvasPersistenceArgs) {
  useEffect(() => {
    if (!enabled) {
      return;
    }
    markAutosavePending();
    let pending = true;
    const save = () => {
      if (!pending) {
        return;
      }
      pending = false;
      window.clearTimeout(timeoutId);
      // It records its own failure (`autosave` in appStatus), and never rejects.
      autosaveWorkingCopy(document, documentId).catch(reportFailure('Failed to store the canvas'));
    };
    const timeoutId = window.setTimeout(save, 150);

    // A reload or a closing tab would drop the pending save, and with it the
    // last edit. Saving as the page goes away is best effort: the write is
    // asynchronous, but it is started while the page is still there.
    const saveWhenHidden = () => {
      if (window.document.visibilityState === 'hidden') {
        save();
      }
    };
    window.addEventListener('pagehide', save);
    window.document.addEventListener('visibilitychange', saveWhenHidden);

    return () => {
      window.clearTimeout(timeoutId);
      window.removeEventListener('pagehide', save);
      window.document.removeEventListener('visibilitychange', saveWhenHidden);
    };
  }, [document, documentId, enabled]);
}
