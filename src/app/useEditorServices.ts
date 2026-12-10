import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

import { reportFailure, selectAllStorageRead, selectAutosaveEnabled, useAppStatus } from '../editor/actions/appStatus';
import { saveDocument, startDocumentLibrary } from '../editor/actions/documentLibrary';
import { useDocumentLibrarySession } from '../editor/actions/documentLibrarySession';
import { favoriteFontFilesOf, startFavorites, useFavorites } from '../editor/actions/favorites';
import { importImage } from '../editor/actions/fileActions';
import { importGoogleFont } from '../editor/actions/fontActions';
import { findMissingFonts } from '../editor/fonts/fontRegistry';
import { previewPixelRatio } from '../editor/io/documentPreview';
import type { ProjectDocument } from '../editor/document/documentTypes';
import type { StageHandle } from '../editor/rendering/interaction/stageTypes';
import { useEditorStore } from '../editor/state/store';
import { collapseGroups, toggleInspectorTab } from '../editor/ui/shellStore';
import { installEditorShortcuts } from './editorShortcuts';
import { useCanvasPersistence } from './useCanvasPersistence';
import { useMissingGoogleFonts } from './useMissingGoogleFonts';
import { useUploadedFontPersistence } from './useUploadedFontPersistence';

interface UseEditorServicesArgs {
  /**
   * Every bundled font has been registered or has failed to load. Until then a
   * font the document references may simply not have arrived yet.
   */
  fontsReady: boolean;
  /** The renderer showing the canvas, used to draw library previews; null while there is none. */
  getRendererHandle: () => StageHandle | null;
  /**
   * A modal dialog the app opened is up (the library, the Google font
   * import). It suspends the shortcuts, as a library operation under way does:
   * cut, copy and paste in it must not act on the canvas behind it.
   */
  dialogOpen?: boolean;
}

/** A small image of the canvas the stage is showing, as a PNG data URL, or null without a stage. */
async function capturePreview(handle: StageHandle | null, document: ProjectDocument): Promise<string | null> {
  if (!handle) return null;
  const { width, height } = document.canvas;
  const canvas = await handle.exportToCanvas({
    x: 0,
    y: 0,
    contentWidth: width,
    contentHeight: height,
    pixelRatio: previewPixelRatio(document.canvas),
    afterChange: false,
    // A thumbnail, made at every save to the library: it takes the text,
    // generators and SVG images as the screen draws them rather than pay for
    // drawing them again (B3, B104).
    screenPictures: true,
  });
  // A thumbnail is small: encoding it at once costs little.
  const dataUrl = canvas.toDataURL('image/png');
  return dataUrl.startsWith('data:image/') ? dataUrl : null;
}

/** Duplicates the selection (Ctrl/Cmd+D); a duplicate's new groups are shown collapsed in Layers. */
function duplicateSelection() {
  collapseGroups(useEditorStore.getState().duplicateSelectedNodes());
}

/**
 * What runs beside the editor while it is shown, and owns no state of its own:
 * the library and the favorites are read, the shortcuts listen, the working
 * copy is autosaved, missing fonts are found and fetched from Google Fonts,
 * and stored fonts that nothing references are pruned once, unless something
 * stored could not be read (`appStatus`). Mount it only once startup has put
 * the saved canvas in the store and read the library (`useEditorStartup`).
 * The components read and change the stores themselves.
 */
export function useEditorServices({ dialogOpen = false, fontsReady, getRendererHandle }: UseEditorServicesArgs) {
  const document = useEditorStore((state) => state.editor.document);
  const availableFonts = useEditorStore((state) => state.editor.session.availableFonts);
  const missingFontFamilies = useEditorStore((state) => state.editor.session.missingFontFamilies);
  const setMissingFontFamilies = useEditorStore((state) => state.setMissingFontFamilies);
  const documentId = useDocumentLibrarySession((state) => state.currentId);
  const libraryEntries = useDocumentLibrarySession((state) => state.entries);
  const libraryEntriesKnown = useDocumentLibrarySession((state) => state.entriesKnown);
  const autosaveEnabled = useAppStatus(selectAutosaveEnabled);
  const allStorageRead = useAppStatus(selectAllStorageRead);
  const favorites = useFavorites((state) => state.favorites);
  const favoriteFonts = useFavorites((state) => state.favoriteFonts);
  const favoritesReady = useFavorites((state) => state.favoritesReady && state.favoriteFontsReady);
  const favoritesComplete = useFavorites((state) => state.favoritesComplete && state.favoriteFontsComplete);

  useEffect(() => startFavorites(), []);
  useEffect(
    () =>
      startDocumentLibrary((previewDocument) => capturePreview(getRendererHandle(), previewDocument)),
    [getRendererHandle],
  );

  useEffect(() => {
    if (!fontsReady) {
      return;
    }
    setMissingFontFamilies(findMissingFonts(document.fonts, availableFonts));
  }, [availableFonts, document.fonts, fontsReady, setMissingFontFamilies]);
  const importMissingGoogleFont = useCallback(
    // Nobody asked for this import: an error on screen is not its to clear.
    (request: Parameters<typeof importGoogleFont>[0]) => importGoogleFont(request, { userStarted: false }),
    [],
  );
  useMissingGoogleFonts({
    missingFontFamilies,
    documentFonts: document.fonts,
    importGoogleFont: importMissingGoogleFont,
  });

  useCanvasPersistence({ document, documentId, enabled: autosaveEnabled });
  const libraryFonts = useMemo(() => libraryEntries.flatMap((entry) => entry.fonts), [libraryEntries]);
  const favoriteFontFiles = useMemo(() => favoriteFontFilesOf(favoriteFonts), [favoriteFonts]);
  useUploadedFontPersistence({
    documentFonts: document.fonts,
    favoriteFontFiles,
    favorites,
    // Both kinds of favorite keep fonts: nothing is pruned before both are read.
    favoritesReady,
    libraryFonts,
    libraryReady: libraryEntriesKnown,
    storageRead: allStorageRead && favoritesComplete,
  });

  // Read at each key: the shortcuts are installed once, when the editor mounts.
  const dialogOpenRef = useRef(dialogOpen);
  useLayoutEffect(() => {
    dialogOpenRef.current = dialogOpen;
  }, [dialogOpen]);
  useEffect(
    () =>
      installEditorShortcuts({
        isSuspended: () => dialogOpenRef.current || useDocumentLibrarySession.getState().busy,
        onDuplicate: duplicateSelection,
        onPasteImageFile: importImage,
        onSave: () => {
          // It shows its own failures; a rejection would be a bug, and is
          // shown on the error surface all the same.
          saveDocument().catch(reportFailure('Failed to save the canvas'));
        },
        toggleInspectorTab,
      }),
    [],
  );
}
