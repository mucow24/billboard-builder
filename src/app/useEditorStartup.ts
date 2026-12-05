import { useEffect, useState } from 'react';

import { refreshSetAside, reportFailure, useAppStatus } from '../editor/actions/appStatus';
import { getErrorMessage } from '../editor/actions/errorUtils';
import { loadDocumentLibrarySession } from '../editor/actions/documentLibrarySession';
import { runEditorStartup } from './editorStartup';
import { holdEditorTabLock, OTHER_TAB_NOTICE_DELAY_MS } from './editorTabLock';
import { restoreUploadedFontsForReferences } from '../editor/actions/uploadedFontPersistence';
import type { UploadedFont } from '../editor/document/documentTypes';
import { loadBundledFonts } from '../editor/fonts/browserFontLoader';
import { listAvailableFont } from '../editor/fonts/fontRegistry';
import { followFontList } from '../editor/actions/fontActions';
import { defaultCanvasPersistenceService } from '../editor/persistence/canvasPersistenceService';
import { whenRendererStarted } from '../editor/rendering/rendererStarted';
import { useEditorStore } from '../editor/state/store';

export interface EditorStartupState {
  /** The saved canvas, if any, is in the editor. Until then the editor must not be shown. */
  canvasReady: boolean;
  /** Every bundled font has been registered or has failed to load. */
  fontsReady: boolean;
  /**
   * Another tab of the app holds the editor's lock (`holdEditorTabLock`), so
   * this one waits, reading nothing, until that tab closes.
   */
  otherTabOpen: boolean;
}

/**
 * Runs `runEditorStartup` against the editor store once, when the app mounts
 * and this tab holds the editor's lock.
 */
export function useEditorStartup(): EditorStartupState {
  const [state, setState] = useState<EditorStartupState>({
    canvasReady: false,
    fontsReady: false,
    otherTabOpen: false,
  });

  useEffect(() => {
    let cancelled = false;
    let canvasReady = false;
    const { loadDocument } = useEditorStore.getState();
    // The editor's font list is the registry's: the session follows it.
    const stopFollowingFontList = followFontList();
    const listFont = (font: UploadedFont) => {
      if (!cancelled) {
        listAvailableFont(font);
      }
    };

    const start = () =>
      runEditorStartup({
        // Recorded whether or not this run is the one kept: the saved canvas is
        // set aside once, by whichever run reads it first.
        loadSavedCanvas: () =>
          defaultCanvasPersistenceService.load((setAside) =>
            useAppStatus.setState({ workingCopySetAsideThisSession: setAside.id }),
          ),
        // Shown, as well as autosave being off: in a browser without IndexedDB,
        // or with storage turned off, this is how the user learns nothing is kept.
        onSavedCanvasReadFailed: (error) =>
          useAppStatus.setState({
            workingCopyReadFailed: true,
            errorMessage: `The canvas stored in this browser could not be read (${getErrorMessage(error, 'Unknown error.')}), so nothing is stored this session. Save to JSON to keep your work.`,
          }),
        loadSetAside: refreshSetAside,
        loadLibrarySession: (hasSavedCanvas) =>
          loadDocumentLibrarySession({
            hasWorkingCopy: hasSavedCanvas,
            isCancelled: () => cancelled,
          }),
        loadBundledFonts,
        restoreUploadedFonts: restoreUploadedFontsForReferences,
        listAvailableFont: listFont,
        loadDocument,
        onCanvasReady: () => {
          canvasReady = true;
          setState((current) => ({ ...current, canvasReady: true }));
        },
        onFontsReady: () => setState((current) => ({ ...current, fontsReady: true })),
        rendererStarted: whenRendererStarted,
        isCancelled: () => cancelled,
      });

    // Nothing is read until this tab holds the lock. If another tab has it
    // and does not let go within the delay, that is said in place of the
    // editor, which then starts by itself when the other tab closes.
    const noticeTimer = setTimeout(
      () => setState((current) => ({ ...current, otherTabOpen: true })),
      OTHER_TAB_NOTICE_DELAY_MS,
    );
    const startOnceHeld = async () => {
      await holdEditorTabLock();
      clearTimeout(noticeTimer);
      if (cancelled) {
        return;
      }
      setState((current) => ({ ...current, otherTabOpen: false }));
      await start();
    };
    startOnceHeld().catch((error: unknown) => {
      // The lock and each step of startup catch their own failures, so this
      // is a bug: show the editor with the error rather than the boot spinner
      // for good. If it fails before the saved canvas is in, that canvas may
      // still be stored, and nothing is autosaved over it.
      clearTimeout(noticeTimer);
      if (cancelled) {
        return;
      }
      reportFailure('The editor did not start cleanly')(error);
      if (!canvasReady) {
        useAppStatus.setState({ workingCopyReadFailed: true });
      }
      setState({ canvasReady: true, fontsReady: true, otherTabOpen: false });
    });

    return () => {
      cancelled = true;
      clearTimeout(noticeTimer);
      stopFollowingFontList();
    };
  }, []);

  return state;
}
