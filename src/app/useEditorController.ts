import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { reportFailure, setErrorMessage, useAppStatus, type AutosaveStatus } from './appStatus';
import { useCanvasPersistence } from './useCanvasPersistence';
import {
  useDocumentLibraryController,
  type LeaveChoice,
  type LeaveRequest,
} from './useDocumentLibraryController';
import { useEditorShortcuts } from './useEditorShortcuts';
import { useFavoriteFontsController } from './useFavoriteFontsController';
import { useFavoritesController } from './useFavoritesController';
import { useFileIOController } from './useFileIOController';
import { useFontController } from './useFontController';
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
import type { ProjectDocument } from '../editor/document/documentTypes';
import { flattenLayerRows } from '../editor/document/sceneGraph';
import { previewPixelRatio } from '../editor/io/documentPreview';
import type { StageHandle } from '../editor/rendering/interaction/stageTypes';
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
  getRendererHandle: () => StageHandle | null;
  /**
   * A modal dialog the app opened is up (the Google font import). Like the
   * library's dialogs, it suspends the shortcuts: cut, copy and paste in it
   * must not act on the canvas behind it.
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
  const [libraryOpen, setLibraryOpen] = useState(false);
  // The question put to the user before a document with unsaved changes is
  // replaced, while it waits for an answer.
  const [leavePrompt, setLeavePrompt] = useState<LeaveRequest | null>(null);
  const answerLeaveRef = useRef<((choice: LeaveChoice) => void) | null>(null);
  const confirmLeave = useCallback(
    (request: LeaveRequest) =>
      new Promise<LeaveChoice>((resolve) => {
        answerLeaveRef.current = resolve;
        setLeavePrompt(request);
      }),
    [],
  );
  const answerLeavePrompt = useCallback((choice: LeaveChoice) => {
    answerLeaveRef.current?.(choice);
    answerLeaveRef.current = null;
    setLeavePrompt(null);
  }, []);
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
    addImageItem,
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
    toggleSelectionTextStyle,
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
    availableFonts,
    dispatch,
    document,
    registerAvailableFont,
    selectedNodeIds,
    setErrorMessage,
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
    setErrorMessage,
  });

  const { handleFontUpload, handleGoogleFontImport } = useFontController({
    registerAvailableFont,
    setErrorMessage,
  });

  const {
    handleImageFile,
    handleImageUpload,
    handleExport,
    handleExportJson,
    handleExportSvg,
    handleExportToClipboard,
  } = useFileIOController({
    document,
    addImageItem,
    setActiveTool,
    setErrorMessage,
  });

  // A small image of the canvas the stage is showing, or null without a stage.
  const capturePreview = useCallback(
    async (previewDocument: ProjectDocument) => {
      const handle = getRendererHandle();
      if (!handle) return null;
      const { width, height } = previewDocument.canvas;
      const dataUrl = await handle.exportToDataURL({
        contentWidth: width,
        contentHeight: height,
        pixelRatio: previewPixelRatio(previewDocument.canvas),
        mimeType: 'image/png',
      });
      return dataUrl.startsWith('data:image/') ? dataUrl : null;
    },
    [getRendererHandle],
  );
  const { actions: library, state: libraryState } = useDocumentLibraryController({
    document,
    capturePreview,
    confirmLeave,
    setErrorMessage,
  });
  const libraryFonts = useMemo(
    () => libraryState.entries.flatMap((entry) => entry.fonts),
    [libraryState.entries],
  );

  // Each of these shows its own failures; a rejection would be a bug, and is
  // shown on the error surface all the same.
  const handleSave = useCallback(() => {
    library.saveDocument().catch(reportFailure('Failed to save the canvas'));
  }, [library]);
  const handleRevert = useCallback(() => {
    library.revertDocument().catch(reportFailure('Failed to revert the canvas'));
  }, [library]);
  const handleNewProject = useCallback(async () => {
    await library.newDocument();
  }, [library]);
  const handleMakeCopy = useCallback(() => {
    library.copyDocument().catch(reportFailure('Failed to make a copy of the canvas'));
  }, [library]);
  const openLibrary = useCallback(() => {
    setLibraryOpen(true);
    library.loadLibraryPreviews().catch(reportFailure('Failed to read the library previews'));
  }, [library]);
  const closeLibrary = useCallback(() => setLibraryOpen(false), []);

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
    importGoogleFont: (request) => handleGoogleFontImport(request, { clearError: false }),
  });

  const setAside = useSetAside(setErrorMessage);
  // What the top bar says beside the canvas name.
  const autosaveState: AutosaveStatus['state'] | 'off' = setAside.autosaveEnabled ? autosave.state : 'off';
  useCanvasPersistence({
    document,
    documentId: libraryState.documentId,
    enabled: setAside.autosaveEnabled,
  });
  useUploadedFontPersistence({
    documentFonts: document.fonts,
    favoriteFontFiles,
    favorites,
    // Both kinds of favorite keep fonts: nothing is pruned before both are read.
    favoritesReady: favoritesReady && favoriteFontsReady,
    libraryFonts,
    libraryReady: libraryState.entriesKnown,
    storageRead: setAside.allStorageRead && favoritesComplete && favoriteFontsComplete,
  });

  useEditorShortcuts({
    deleteSelectedNodes,
    dispatch,
    duplicateSelectedNodes: wrappedDuplicateSelectedNodes,
    groupSelectedNodes,
    nudgeSelectedNodes,
    onPasteImageFile: handleImageFile,
    onSave: handleSave,
    suspended: libraryOpen || libraryState.busy || dialogOpen,
    redo,
    reorderSelectedNode,
    selectParentNode,
    selectAllNodes,
    setActiveTool,
    toggleInspectorTab,
    toggleSelectionTextStyle,
    undo,
    ungroupSelectedNode,
  });

  return {
    actions: {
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
      handleExport,
      handleExportJson,
      handleExportSvg,
      handleExportToClipboard,
      handleFontUpload,
      handleGoogleFontImport,
      handleImageUpload,
      handleMakeCopy,
      handleNewProject,
      handleOpenProject: library.importProjectFile,
      handleRevert,
      handleSave,
      answerLeavePrompt,
      openLibrary,
      closeLibrary,
      openLibraryDocument: library.openLibraryDocument,
      renameLibraryDocument: library.renameLibraryDocument,
      deleteLibraryDocument: library.deleteLibraryDocument,
      duplicateLibraryDocument: library.duplicateLibraryDocument,
      exportLibraryDocument: library.exportLibraryDocument,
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
      canRevert: libraryState.canRevert,
      canUndo,
      autosave: autosaveState,
      autosaveFailure: setAside.autosaveEnabled && autosave.state === 'failed' ? autosave.reason : null,
      autosaveHeldBy: setAside.autosaveHeldBy,
      document,
      documentId: libraryState.documentId,
      errorMessage,
      favoriteFontNames,
      hasUnsavedChanges: libraryState.hasUnsavedChanges,
      inspectorPanel,
      leavePrompt,
      libraryBusy: libraryState.busy,
      libraryEntries: libraryState.entries,
      libraryEntriesKnown: libraryState.entriesKnown,
      libraryOpen,
      libraryPreviews: libraryState.previews,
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
