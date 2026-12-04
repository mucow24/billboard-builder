import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { reportFailure, useAppStatus, type AutosaveStatus } from '../editor/actions/appStatus';
import { useCanvasPersistence } from './useCanvasPersistence';
import { saveDocument, startDocumentLibrary } from '../editor/actions/documentLibrary';
import { useDocumentLibrarySession } from '../editor/actions/documentLibrarySession';
import { installEditorShortcuts } from './editorShortcuts';
import { importImage } from '../editor/actions/fileActions';
import { importGoogleFont } from '../editor/actions/fontActions';
import { useFavoriteFontsController } from './useFavoriteFontsController';
import { useFavoritesController } from './useFavoritesController';
import { useMissingGoogleFonts } from './useMissingGoogleFonts';
import { useSetAside } from './useSetAside';
import { useUploadedFontPersistence } from './useUploadedFontPersistence';
import { findMissingFonts } from '../editor/fonts/fontRegistry';
import {
  selectCanRedo,
  selectCanUndo,
  selectSelectedNode,
} from '../editor/core/selectors';
import { flattenLayerRows } from '../editor/document/sceneGraph';
import { captureDocumentPreview } from '../editor/io/documentPreview';
import type { CanvasRendererHandle } from '../editor/rendering/renderer/canvasRendererTypes';
import { useEditorStore } from '../editor/state/store';
import type { InspectorTab } from '../editor/ui/inspector/types';
import { collapseGroups } from '../editor/ui/shellStore';

export interface InspectorPanelState {
  tab: InspectorTab;
  collapsed: boolean;
}

interface UseEditorControllerArgs {
  /**
   * Every bundled font has been registered or has failed to load. Until then a
   * font the document references may simply not have arrived yet.
   */
  fontsReady: boolean;
  /** The renderer showing the canvas, used to draw library previews; null while there is none. */
  getRendererHandle: () => CanvasRendererHandle | null;
  /**
   * A modal dialog the app opened is up (the library, the Google font
   * import). It suspends the shortcuts, as a library operation under way does:
   * cut, copy and paste in it must not act on the canvas behind it.
   */
  dialogOpen?: boolean;
}

/**
 * The editor's state and actions. Mount it only once startup has put the saved
 * canvas in the store and read the library (`useEditorStartup`): from its first
 * render the document is autosaved, and stored fonts that nothing references
 * are deleted, unless something stored could not be read (`appStatus`).
 */
export function useEditorController({
  dialogOpen = false,
  fontsReady,
  getRendererHandle,
}: UseEditorControllerArgs) {
  // The app's error surface, which the window's uncaught-error listeners share.
  const errorMessage = useAppStatus((status) => status.errorMessage);
  const autosave = useAppStatus((status) => status.autosave);
  const documentId = useDocumentLibrarySession((state) => state.currentId);
  const libraryEntries = useDocumentLibrarySession((state) => state.entries);
  const libraryEntriesKnown = useDocumentLibrarySession((state) => state.entriesKnown);
  const [inspectorPanel, setInspectorPanel] = useState<InspectorPanelState>({
    tab: 'properties',
    collapsed: false,
  });

  const toggleInspectorTab = useCallback((tab: InspectorTab) => {
    setInspectorPanel((current) =>
      current.tab === tab
        ? { tab, collapsed: !current.collapsed }
        : { tab, collapsed: false },
    );
  }, []);

  const {
    editor,
    deleteSelectedNodes,
    dispatch,
    duplicateSelectedNodes,
    groupSelectedNodes,
    nudgeSelectedNodes,
    redo,
    registerAvailableFont,
    reorderSelectedNode,
    selectAllNodes,
    selectParentNode,
    setActiveTool,
    setCanvasSize,
    setMissingFontFamilies,
    undo,
    ungroupSelectedNode,
  } = useEditorStore();

  // A duplicate's new groups are shown collapsed in Layers.
  const wrappedDuplicateSelectedNodes = useCallback(() => {
    collapseGroups(duplicateSelectedNodes());
  }, [duplicateSelectedNodes]);

  const { document, history, session } = editor;
  const {
    activeTool,
    availableFonts,
    missingFontFamilies,
    selectedNodeIds,
  } = session;
  const selectedNode = selectSelectedNode(document, editor) ?? null;
  const layerRows = flattenLayerRows(document.nodes);
  const canUndo = selectCanUndo(history);
  const canRedo = selectCanRedo(history);

  const {
    favorites,
    favoritesComplete,
    favoritesReady,
    deleteFavorite,
    insertFavorite,
    recolorFavorite,
    renameFavorite,
    reorderFavorite,
    saveSelectionAsFavorite,
  } = useFavoritesController({
    availableFonts,
    dispatch,
    document,
    registerAvailableFont,
    selectedNodeIds,
  });

  const {
    favoriteFontFiles,
    favoriteFontNames,
    favoriteFontsComplete,
    favoriteFontsReady,
    toggleFavoriteFont,
  } = useFavoriteFontsController({
    availableFonts,
    registerAvailableFont,
  });

  useEffect(
    () =>
      startDocumentLibrary((previewDocument) =>
        captureDocumentPreview(getRendererHandle(), previewDocument.canvas),
      ),
    [getRendererHandle],
  );
  const libraryFonts = useMemo(
    () => libraryEntries.flatMap((entry) => entry.fonts),
    [libraryEntries],
  );

  useEffect(() => {
    if (!fontsReady) {
      return;
    }
    setMissingFontFamilies(findMissingFonts(document.fonts, availableFonts));
  }, [availableFonts, document.fonts, fontsReady, setMissingFontFamilies]);
  useMissingGoogleFonts({
    missingFontFamilies,
    documentFonts: document.fonts,
    // Nobody asked for this import: an error on screen is not its to clear.
    importGoogleFont: (request) => importGoogleFont(request, { userStarted: false }),
  });

  const setAside = useSetAside();
  // What the top bar says beside the canvas name.
  const autosaveState: AutosaveStatus['state'] | 'off' = setAside.autosaveEnabled ? autosave.state : 'off';
  useCanvasPersistence({
    document,
    documentId,
    enabled: setAside.autosaveEnabled,
  });
  useUploadedFontPersistence({
    documentFonts: document.fonts,
    favoriteFontFiles,
    favorites,
    // Both kinds of favorite keep fonts: nothing is pruned before both are read.
    favoritesReady: favoritesReady && favoriteFontsReady,
    libraryFonts,
    libraryReady: libraryEntriesKnown,
    storageRead: setAside.allStorageRead && favoritesComplete && favoriteFontsComplete,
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
        onDuplicate: wrappedDuplicateSelectedNodes,
        onPasteImageFile: importImage,
        onSave: () => {
          // It shows its own failures; a rejection would be a bug, and is
          // shown on the error surface all the same.
          saveDocument().catch(reportFailure('Failed to save the canvas'));
        },
        toggleInspectorTab,
      }),
    [toggleInspectorTab, wrappedDuplicateSelectedNodes],
  );

  return {
    actions: {
      deleteFavorite,
      renameFavorite,
      recolorFavorite,
      reorderFavorite,
      deleteSelectedNodes,
      discardSetAside: setAside.discard,
      dispatch,
      downloadSetAside: setAside.download,
      duplicateSelectedNodes: wrappedDuplicateSelectedNodes,
      groupSelectedNodes,
      nudgeSelectedNodes,
      redo,
      reorderSelectedNode,
      saveSelectionAsFavorite,
      selectParentNode,
      selectAllNodes,
      setActiveTool,
      setCanvasSize,
      insertFavorite,
      toggleInspectorTab,
      toggleFavoriteFont,
      undo,
      ungroupSelectedNode,
    },
    state: {
      activeTool,
      availableFonts,
      canRedo,
      canUndo,
      autosave: autosaveState,
      autosaveFailure: setAside.autosaveEnabled && autosave.state === 'failed' ? autosave.reason : null,
      autosaveHeldBy: setAside.autosaveHeldBy,
      document,
      documentId,
      errorMessage,
      favoriteFontNames,
      inspectorPanel,
      layerRows,
      selectedNode,
      selectedNodeIds,
      favorites,
      setAsideRecords: setAside.records,
    },
  };
}
