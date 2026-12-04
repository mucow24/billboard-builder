import { useEffect, useState } from 'react';

import { refreshSetAside, useAppStatus } from './appStatus';
import { loadDocumentLibrarySession } from './documentLibrarySession';
import { runEditorStartup } from './editorStartup';
import { holdEditorTabLock, OTHER_TAB_NOTICE_DELAY_MS } from './editorTabLock';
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
    const { loadDocument, registerAvailableFont } = useEditorStore.getState();
    const registerFont = (font: UploadedFont) => {
      if (!cancelled) {
        registerAvailableFont(font);
      }
    };

    const start = () => {
      void runEditorStartup({
        loadSavedCanvas: () => defaultCanvasPersistenceService.load(),
        onSavedCanvasReadFailed: () => useAppStatus.setState({ workingCopyReadFailed: true }),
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
        onCanvasReady: () => setState((current) => ({ ...current, canvasReady: true })),
        onFontsReady: () => setState((current) => ({ ...current, fontsReady: true })),
        isCancelled: () => cancelled,
      });
    };

    // Nothing is read until this tab holds the lock. If another tab has it
    // and does not let go within the delay, that is said in place of the
    // editor, which then starts by itself when the other tab closes.
    const noticeTimer = setTimeout(
      () => setState((current) => ({ ...current, otherTabOpen: true })),
      OTHER_TAB_NOTICE_DELAY_MS,
    );
    void holdEditorTabLock().then(() => {
      clearTimeout(noticeTimer);
      if (!cancelled) {
        setState((current) => ({ ...current, otherTabOpen: false }));
        start();
      }
    });

    return () => {
      cancelled = true;
      clearTimeout(noticeTimer);
    };
  }, []);

  return state;
}
