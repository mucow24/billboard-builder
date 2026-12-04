import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { reportFailure, useAppStatus, type AutosaveStatus } from './appStatus';
import { useCanvasPersistence } from './useCanvasPersistence';
import { saveDocument, startDocumentLibrary } from './documentLibrary';
import { useDocumentLibrarySession } from './documentLibrarySession';
import { installEditorShortcuts } from './editorShortcuts';
import { importImage } from './fileActions';
import { importGoogleFont } from './fontActions';
import { useFavoriteFontsController } from './useFavoriteFontsController';
import { useFavoritesController } from './useFavoritesController';
import { useMissingGoogleFonts } from './useMissingGoogleFonts';
import { useSetAside } from './useSetAside';
import { useUploadedFontPersistence } from './useUploadedFontPersistence';
import { findMissingFonts } from '../editor/fonts/fontRegistry';
import {
  selectCanRedo,
  selectCanUndo,
  selectSelectedGroup,
  selectSelectedItem,
  selectSelectedItems,
  selectSelectedNode,
} from '../editor/core/selectors';
import { flattenLayerRows } from '../editor/document/sceneGraph';
import { captureDocumentPreview } from '../editor/io/documentPreview';
import type { CanvasRendererHandle } from '../editor/rendering/renderer/canvasRendererTypes';
import { useEditorStore } from '../editor/state/store';
import type { InspectorTab } from '../editor/ui/inspector/types';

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
  const [pendingCollapsedGroupIds, setPendingCollapsedGroupIds] = useState<string[]>([]);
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
    applyTransaction,
    deleteNode,
    deleteSelectedNodes,
    dispatch,
    duplicateSelectedNodes,
    groupSelectedNodes,
    moveNode,
    nudgeSelectedNodes,
    redo,
    registerAvailableFont,
    reorderSelectedNode,
    selectAllNodes,
    selectParentNode,
    selectSingleNode,
    setActiveTool,
    setCanvasSize,
    setMissingFontFamilies,
    setSelectionLocked,
    toggleSelectedNode,
    undo,
    ungroupSelectedNode,
    updateSelectedGroup,
    updateSelectionItems,
  } = useEditorStore();

  const wrappedDuplicateSelectedNodes = useCallback(() => {
    const groupIds = duplicateSelectedNodes();
    if (groupIds.length > 0) {
      setPendingCollapsedGroupIds(groupIds);
    }
  }, [duplicateSelectedNodes]);

  const clearPendingCollapsedGroupIds = useCallback(() => {
    setPendingCollapsedGroupIds([]);
  }, []);

  const { document, history, session } = editor;
  const {
    activeTool,
    availableFonts,
    missingFontFamilies,
    selectedNodeIds,
  } = session;
  const selectedNode = selectSelectedNode(document, editor) ?? null;
  const selectedItem = selectSelectedItem(document, editor) ?? null;
  const selectedGroup = selectSelectedGroup(document, editor) ?? null;
  const selectedItems = selectSelectedItems(document, editor);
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
    applyTransaction,
    availableFonts,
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
      applyTransaction,
      deleteFavorite,
      deleteNode,
      renameFavorite,
      recolorFavorite,
      reorderFavorite,
      deleteSelectedNodes,
      discardSetAside: setAside.discard,
      dispatch,
      downloadSetAside: setAside.download,
      clearPendingCollapsedGroupIds,
      duplicateSelectedNodes: wrappedDuplicateSelectedNodes,
      groupSelectedNodes,
      moveNode,
      nudgeSelectedNodes,
      redo,
      reorderSelectedNode,
      saveSelectionAsFavorite,
      selectParentNode,
      selectAllNodes,
      selectSingleNode,
      setActiveTool,
      setCanvasSize,
      setSelectionLocked,
      insertFavorite,
      toggleInspectorTab,
      toggleFavoriteFont,
      toggleSelectedNode,
      undo,
      ungroupSelectedNode,
      updateSelectedGroup,
      updateSelectionItems,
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
      pendingCollapsedGroupIds,
      missingFontFamilies,
      selectedGroup,
      selectedItem,
      selectedItems,
      selectedNode,
      selectedNodeIds,
      favorites,
      setAsideRecords: setAside.records,
    },
  };
}
