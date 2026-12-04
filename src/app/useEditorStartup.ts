import { useEffect, useState } from 'react';

import { refreshSetAside, reportFailure, useAppStatus } from './appStatus';
import { getErrorMessage } from './errorUtils';
import { loadDocumentLibrarySession } from './documentLibrarySession';
import { runEditorStartup } from './editorStartup';
import { restoreUploadedFontsForReferences } from './uploadedFontPersistence';
import type { UploadedFont } from '../editor/document/documentTypes';
import { loadBundledFonts } from '../editor/fonts';
import { defaultCanvasPersistenceService } from '../editor/persistence/canvasPersistenceService';
import { useEditorStore } from '../editor/state/store';

export interface EditorStartupState {
  /** The saved canvas, if any, is in the editor. Until then the editor must not be shown. */
  canvasReady: boolean;
  /** Every bundled font has been registered or has failed to load. */
  fontsReady: boolean;
}

/** Runs `runEditorStartup` against the editor store once, when the app mounts. */
export function useEditorStartup(): EditorStartupState {
  const [state, setState] = useState<EditorStartupState>({
    canvasReady: false,
    fontsReady: false,
  });

  useEffect(() => {
    let cancelled = false;
    let canvasReady = false;
    const { loadDocument, registerAvailableFont } = useEditorStore.getState();
    const registerFont = (font: UploadedFont) => {
      if (!cancelled) {
        registerAvailableFont(font);
      }
    };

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
      restoreUploadedFonts: (references) =>
        restoreUploadedFontsForReferences({
          references,
          availableFonts: [],
          registerAvailableFont: registerFont,
        }),
      registerAvailableFont: registerFont,
      loadDocument,
      onCanvasReady: () => {
        canvasReady = true;
        setState((current) => ({ ...current, canvasReady: true }));
      },
      onFontsReady: () => setState((current) => ({ ...current, fontsReady: true })),
      isCancelled: () => cancelled,
    }).catch((error: unknown) => {
      // Each step catches its own failures, so this is a bug: show the editor
      // with the error rather than the boot spinner for good. If it fails
      // before the saved canvas is in, that canvas may still be stored, and
      // nothing is autosaved over it.
      if (cancelled) {
        return;
      }
      reportFailure('The editor did not start cleanly')(error);
      if (!canvasReady) {
        useAppStatus.setState({ workingCopyReadFailed: true });
      }
      setState({ canvasReady: true, fontsReady: true });
    });

    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
