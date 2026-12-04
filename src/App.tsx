import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { CanvasRendererHandle } from './editor/rendering/renderer/canvasRendererTypes';

import { clearError, reportFailure, useAppStatus } from './app/appStatus';
import {
  answerLeaveRequest,
  copyDocument,
  deleteLibraryDocument,
  duplicateLibraryDocument,
  exportLibraryDocument,
  importProjectFile,
  loadLibraryPreviews,
  newDocument,
  openLibraryDocument,
  renameLibraryDocument,
  revertDocument,
  saveDocument,
} from './app/documentLibrary';
import { useDocumentLibrarySession } from './app/documentLibrarySession';
import { EditorErrorBoundary } from './app/EditorErrorBoundary';
import { readEditorRuntimeFlags } from './app/editorRuntimeFlags';
import { copyPngToClipboard, exportPng, exportSvg, importImageFiles, saveToJson } from './app/fileActions';
import { importGoogleFont, uploadFont } from './app/fontActions';
import { useEditorController } from './app/useEditorController';
import { useEditorStartup } from './app/useEditorStartup';
import { useKeyHeld } from './editor/input/useKeyHeld';
import { useStatusToast } from './app/useStatusToast';
import { removeBootShell } from './bootstrapShell';
import { CanvasStage } from './editor/rendering/CanvasStage';
import { getGoogleFontsApiKey } from './editor/fonts/googleFonts/googleFontsApi';
import { AlertBanner } from './editor/ui/AlertBanner';
import { AutosaveStatus } from './editor/ui/AutosaveStatus';
import { DocumentLibraryDialog } from './editor/ui/DocumentLibraryDialog';
import { GoogleFontImportDialog } from './editor/ui/GoogleFontImportDialog';
import { SetAsideBanner } from './editor/ui/SetAsideBanner';
import { StartupNotice } from './editor/ui/StartupNotice';
import { UnsavedChangesDialog } from './editor/ui/UnsavedChangesDialog';
import { ToolPalette } from './editor/ui/ToolPalette';
import { Toolbar } from './editor/ui/Toolbar';
import { PropertiesPanel } from './editor/ui/PropertiesPanel';
import { createGeneratorItem } from './editor/document/documentDefaults';
import { FontImportProvider } from './editor/ui/FontImportContext';
import { FontMenuProvider } from './editor/ui/FontMenuContext';
import { hasUnsavedChanges as differsFromSaved } from './editor/document/documentComparison';
import type { GuideLine } from './editor/document/documentTypes';
import {
  canGroupNodes,
  canReorderNodes,
  canUngroupNode,
  collectLeafItems,
  getNodeById,
  isGroupNode,
  resolveActionNodeIds,
} from './editor/document/sceneGraph';

/**
 * The editor appears once startup has put the saved canvas in place, and the
 * boot spinner stays up until then. Before that there is nothing to use, so
 * nothing can be done that the saved canvas would replace, and nothing is
 * autosaved over it. If the editor throws while rendering, the error screen
 * takes its place (`EditorErrorBoundary`).
 *
 * While startup waits for another tab, a notice says so in place of the
 * spinner: another tab of this build has the editor, or one of an older build
 * keeps the database from being upgraded. Either way it goes on by itself.
 */
export default function App() {
  const { canvasReady, fontsReady, otherTabOpen } = useEditorStartup();
  const upgradeBlocked = useAppStatus((state) => state.databaseUpgradeBlocked);
  const notice = otherTabOpen ? 'other-tab' : upgradeBlocked ? 'upgrade-blocked' : null;

  useLayoutEffect(() => {
    if (canvasReady || notice) {
      removeBootShell();
    }
  }, [canvasReady, notice]);

  if (notice) {
    return <StartupNotice reason={notice} />;
  }
  return canvasReady ? (
    <EditorErrorBoundary>
      <Editor fontsReady={fontsReady} />
    </EditorErrorBoundary>
  ) : null;
}

function Editor({ fontsReady }: { fontsReady: boolean }) {
  const runtimeFlags = readEditorRuntimeFlags();
  const stageRef = useRef<CanvasRendererHandle | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fontInputRef = useRef<HTMLInputElement | null>(null);
  const openInputRef = useRef<HTMLInputElement | null>(null);
  const [guides, setGuides] = useState<GuideLine[]>([]);
  const [exportButtonHovered, setExportButtonHovered] = useState(false);
  const [canvasFocusActive, setCanvasFocusActive] = useState(false);
  const boundsKeyHeld = useKeyHeld('f');
  const showExportBoundsCue = canvasFocusActive || exportButtonHovered || boundsKeyHeld;
  const favoriteStatus = useStatusToast();
  const clipboardStatus = useStatusToast();
  const [topbarHeight, setTopbarHeight] = useState(56);
  const topbarRef = useRef<HTMLDivElement | null>(null);
  const inspectorPanelRef = useRef<HTMLDivElement | null>(null);
  const toolPaletteRef = useRef<HTMLDivElement | null>(null);
  // Fit keeps the canvas clear of what floats over the stage's edges.
  const fitObstructionRefs = useMemo(
    () => ({ top: topbarRef, left: toolPaletteRef, right: inspectorPanelRef }),
    [],
  );
  const getRendererHandle = useCallback(() => stageRef.current, []);
  // Without a key for the Google Fonts API the font menu lists Google greyed out.
  const googleFontsApiKey = useMemo(() => getGoogleFontsApiKey(), []);
  const [googleFontDialogOpen, setGoogleFontDialogOpen] = useState(false);
  const importFontFromFile = useCallback(() => fontInputRef.current?.click(), []);
  const openGoogleFontDialog = useCallback(() => setGoogleFontDialogOpen(true), []);
  const closeGoogleFontDialog = useCallback(() => setGoogleFontDialogOpen(false), []);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const openLibrary = useCallback(() => {
    setLibraryOpen(true);
    loadLibraryPreviews().catch(reportFailure('Failed to read the library previews'));
  }, []);
  const closeLibrary = useCallback(() => setLibraryOpen(false), []);
  const uncaughtError = useAppStatus((status) => status.uncaughtError);
  const savedDocument = useDocumentLibrarySession((session) => session.savedDocument);
  const libraryEntries = useDocumentLibrarySession((session) => session.entries);
  const libraryEntriesKnown = useDocumentLibrarySession((session) => session.entriesKnown);
  const libraryPreviews = useDocumentLibrarySession((session) => session.previews);
  const libraryBusy = useDocumentLibrarySession((session) => session.busy);
  const leaveRequest = useDocumentLibrarySession((session) => session.leaveRequest);

  const {
    actions: {
      deleteFavorite,
      deleteNode,
      deleteSelectedNodes,
      discardSetAside,
      downloadSetAside,
      renameFavorite,
      recolorFavorite,
      reorderFavorite,
      dispatch,
      groupSelectedNodes,
      clearPendingCollapsedGroupIds,
      moveNode,
      redo,
      reorderSelectedNode,
      saveSelectionAsFavorite,
      selectSingleNode,
      setActiveTool,
      setCanvasSize,
      setSelectionLocked,
      insertFavorite,
      toggleFavoriteFont,
      toggleInspectorTab,
      toggleSelectedNode,
      undo,
      ungroupSelectedNode,
      updateSelectedGroup,
      updateSelectionItems,
    },
    state: {
      activeTool,
      autosave,
      autosaveFailure,
      autosaveHeldBy,
      availableFonts,
      canRedo,
      canUndo,
      document,
      documentId,
      errorMessage,
      favoriteFontNames,
      inspectorPanel: { tab: inspectorTab, collapsed: panelCollapsed },
      layerRows,
      missingFontFamilies,
      pendingCollapsedGroupIds,
      selectedGroup,
      selectedItem,
      selectedItems,
      selectedNode,
      selectedNodeIds,
      favorites,
      setAsideRecords,
    },
  } = useEditorController({
    dialogOpen: libraryOpen || (googleFontDialogOpen && googleFontsApiKey !== null),
    fontsReady,
    getRendererHandle,
  });

  // The name of the open document is not part of its unsaved changes.
  const hasUnsavedChanges = useMemo(() => differsFromSaved(document, savedDocument), [document, savedDocument]);
  const canRevert = hasUnsavedChanges && savedDocument !== null;

  // The selection the store's group and reorder actions work on: the toolbar
  // enables their buttons from it, so a button and its shortcut agree.
  const actionNodeIds = resolveActionNodeIds(document.nodes, selectedNodeIds);

  const availableFontFamilies = useMemo(
    () => availableFonts.map((font) => font.family),
    [availableFonts],
  );
  const bundledFontFamilies = useMemo(
    () => availableFonts.filter((font) => font.kind === 'bundled').map((font) => font.family),
    [availableFonts],
  );

  // The fonts the text of the canvas is set in, for the font menu. The list is
  // the same one until the fonts in use change, whatever else about the canvas
  // does: the menu is not drawn again on every frame of a drag.
  const canvasFontFamiliesKey = useMemo(
    () =>
      JSON.stringify(
        [
          ...new Set(
            document.nodes
              .flatMap(collectLeafItems)
              .flatMap((item) => (item.kind === 'text' ? [item.fontFamily] : [])),
          ),
        ].sort(),
      ),
    [document.nodes],
  );
  const canvasFontFamilies = useMemo(
    () => JSON.parse(canvasFontFamiliesKey) as string[],
    [canvasFontFamiliesKey],
  );

  // Guides belong to the document they were dragged out for.
  const [guidesDocumentId, setGuidesDocumentId] = useState(documentId);
  if (guidesDocumentId !== documentId) {
    setGuidesDocumentId(documentId);
    setGuides([]);
  }

  useLayoutEffect(() => {
    const element = topbarRef.current;
    if (!element) {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      // Use borderBoxSize (layout size, unaffected by CSS transforms) with offsetHeight fallback
      const height = entry.borderBoxSize?.[0]?.blockSize ?? element.offsetHeight;
      setTopbarHeight(height);
    });
    observer.observe(element);

    return () => {
      observer.disconnect();
    };
  }, []);


  const handleExportIntentChange = useCallback((active: boolean) => {
    setExportButtonHovered(active);
  }, []);

  const handleCanvasFocusToggle = useCallback(() => {
    setCanvasFocusActive((prev) => !prev);
  }, []);

  return (
    <div className="app-shell" data-fonts-ready={fontsReady} data-library-busy={libraryBusy}>
      <FontImportProvider
        importFromFile={importFontFromFile}
        importFromGoogle={googleFontsApiKey ? openGoogleFontDialog : null}
      >
      <FontMenuProvider
        canvasFamilies={canvasFontFamilies}
        favoriteNames={favoriteFontNames}
        toggleFavorite={toggleFavoriteFont}
      >
      <main className="editor-layout editor-layout-overlay">
        <CanvasStage
          debugMode={runtimeFlags.debugMode}
          showCanvasTestHooks={runtimeFlags.enableCanvasTestHooks}
          showExportBoundsCue={showExportBoundsCue}
          guides={guides}
          onGuidesChange={setGuides}
          fitObstructionRefs={fitObstructionRefs}
          stageRef={stageRef}
        />

        <div
          ref={topbarRef}
          className="overlay-topbar"
          style={{ ['--overlay-topbar-height' as string]: `${topbarHeight}px` }}
        >
          <Toolbar
            background={document.background}
            canvas={document.canvas}
            canDelete={selectedNodeIds.length > 0}
            canGroup={canGroupNodes(document.nodes, actionNodeIds)}
            canReorder={canReorderNodes(document.nodes, actionNodeIds)}
            canUngroup={Boolean(selectedNode && selectedNode.kind === 'group' && canUngroupNode(document.nodes, selectedNode.id))}
            canUndo={canUndo}
            canRedo={canRedo}
            canRevert={canRevert}
            hasUnsavedChanges={hasUnsavedChanges}
            canSaveFavorite={selectedNodeIds.length > 0}
            canvasName={document.name}
            onCanvasNameChange={(name) => dispatch({ type: 'set_canvas_name', name })}
            canvasStatus={<AutosaveStatus state={autosave} />}
            favoriteStatusFading={favoriteStatus.fading}
            favoriteStatusMessage={favoriteStatus.message}
            clipboardStatusFading={clipboardStatus.fading}
            clipboardStatusMessage={clipboardStatus.message}
            canvasFocusActive={canvasFocusActive}
            onCanvasFocusToggle={handleCanvasFocusToggle}
            onBackgroundChange={(background) => dispatch({ type: 'set_background', background })}
            onCanvasSizeChange={setCanvasSize}
            onDelete={deleteSelectedNodes}
            onExport={() => {
              exportPng(stageRef.current).catch(reportFailure('Failed to export PNG'));
            }}
            onSaveToJson={saveToJson}
            onExportSvg={() => {
              exportSvg().catch(reportFailure('Failed to export SVG'));
            }}
            onExportToClipboard={() => {
              copyPngToClipboard(stageRef.current)
                .then((ok) => {
                  if (ok) {
                    clipboardStatus.show('Copied to clipboard');
                  }
                })
                .catch(reportFailure('Failed to copy to clipboard'));
            }}
            onExportIntentChange={handleExportIntentChange}
            onGroup={groupSelectedNodes}
            onLoadFromJson={() => openInputRef.current?.click()}
            onLoadFromLibrary={openLibrary}
            onMakeCopy={() => {
              copyDocument().catch(reportFailure('Failed to make a copy of the canvas'));
            }}
            onNewProject={() => {
              newDocument().catch(reportFailure('Failed to start a new canvas'));
            }}
            onRedo={redo}
            onReorder={reorderSelectedNode}
            onRevert={() => {
              revertDocument().catch(reportFailure('Failed to revert the canvas'));
            }}
            onSave={() => {
              saveDocument().catch(reportFailure('Failed to save the canvas'));
            }}
            onSaveFavorite={() => {
              saveSelectionAsFavorite()
                .then((saved) => {
                  if (saved) {
                    favoriteStatus.show('Added to favorites');
                  }
                })
                .catch(reportFailure('Failed to save favorite'));
            }}
            onUndo={undo}
            onUngroup={ungroupSelectedNode}
            activeInspectorTab={inspectorTab}
            panelCollapsed={panelCollapsed}
            onInspectorTabChange={toggleInspectorTab}
            itemCount={layerRows.length}
            favoriteCount={favorites.length}
            inspectorPanelRef={inspectorPanelRef}
            inspectorPanel={
              <PropertiesPanel
                activeTab={inspectorTab}
                availableFonts={availableFonts}
                canvasSize={document.canvas}
                fonts={document.fonts}
                layerRows={layerRows}
                missingFontFamilies={missingFontFamilies}
                onDeleteFavorite={(favoriteId) => {
                  deleteFavorite(favoriteId).catch(reportFailure('Failed to delete favorite'));
                }}
                onRenameFavorite={(favoriteId, name) => {
                  renameFavorite(favoriteId, name).catch(reportFailure('Failed to rename favorite'));
                }}
                onRecolorFavorite={(favoriteId, color) => {
                  recolorFavorite(favoriteId, color).catch(reportFailure('Failed to update favorite color'));
                }}
                onReorderFavorite={(fromIndex, toIndex) => {
                  reorderFavorite(fromIndex, toIndex).catch(reportFailure('Failed to reorder favorites'));
                }}
                selectedGroup={selectedGroup ?? undefined}
                selectedItem={selectedItem ?? undefined}
                selectedItems={selectedItems}
                selectedNodeIds={selectedNodeIds}
                pendingCollapsedGroupIds={pendingCollapsedGroupIds}
                onClearPendingCollapsedGroupIds={clearPendingCollapsedGroupIds}
                onGroupOpacityChange={updateSelectedGroup}
                onSelectGroupChildren={() => {
                  if (selectedGroup) {
                    dispatch({ type: 'select_nodes', nodeIds: selectedGroup.children.map((c) => c.id) });
                  }
                }}
                onDeleteNode={deleteNode}
                onMoveNode={moveNode}
                onOpenProperties={() => toggleInspectorTab('properties')}
                onRenameGroup={(groupId, name) => {
                  dispatch({ type: 'update_group', groupId, changes: { name } });
                }}
                onItemChange={updateSelectionItems}
                onInsertFavorite={(favoriteId) => {
                  insertFavorite(favoriteId).catch(reportFailure('Failed to insert the favorite'));
                }}
                onSelectionLockedChange={setSelectionLocked}
                onSelectNode={selectSingleNode}
                onToggleNode={toggleSelectedNode}
                onToggleNodeLocked={(nodeId) => {
                  const node = getNodeById(document.nodes, nodeId);
                  if (!node) return;
                  // The selection is left alone: a locked node may stay selected,
                  // and the canvas draws it without transform handles.
                  if (isGroupNode(node)) {
                    dispatch({ type: 'update_group', groupId: nodeId, changes: { locked: !node.locked } });
                  } else {
                    dispatch({ type: 'update_node', itemId: nodeId, changes: { locked: !node.locked } });
                  }
                }}
                onToggleNodeHidden={(nodeId) => {
                  const node = getNodeById(document.nodes, nodeId);
                  if (!node) return;
                  if (isGroupNode(node)) {
                    dispatch({ type: 'update_group', groupId: nodeId, changes: { hidden: !node.hidden } });
                  } else {
                    dispatch({ type: 'update_node', itemId: nodeId, changes: { hidden: !node.hidden } });
                  }
                }}
                onReorder={(mode, nodeId) => dispatch({ type: 'reorder_node', nodeId, mode })}
                favorites={favorites}
              />
            }
          />
        </div>

        <div className="editor-canvas-area">
          <div className="editor-overlays">
            {errorMessage ? (
              <div className="app-status app-status-error overlay-status alert-banner" role="alert">
                <p className="alert-banner-message">{errorMessage}</p>
                <button type="button" className="library-button" onClick={clearError}>
                  Dismiss
                </button>
              </div>
            ) : null}

            <div className="overlay-banners">
              {autosaveFailure !== null ? (
                <AlertBanner
                  label="Changes not stored"
                  message={`Changes could not be stored in this browser (${autosaveFailure}), so a reload would lose them. Save the canvas to JSON to keep them.`}
                  actions={[{ label: 'Save to JSON', onClick: saveToJson }]}
                  testId="autosave-failed-banner"
                />
              ) : null}
              {uncaughtError ? (
                <AlertBanner
                  label="Something went wrong"
                  message={`Something went wrong (${uncaughtError}). The canvas may have stopped responding: save it to JSON, then reload.`}
                  actions={[
                    { label: 'Save to JSON', onClick: saveToJson },
                    { label: 'Reload', onClick: () => window.location.reload() },
                  ]}
                  testId="uncaught-error-banner"
                />
              ) : null}
              <SetAsideBanner
                records={setAsideRecords}
                autosaveHeldBy={autosaveHeldBy}
                onDownload={(id) => {
                  downloadSetAside(id).catch(reportFailure('Failed to download it'));
                }}
                onDiscard={(id) => {
                  discardSetAside(id).catch(reportFailure('Failed to discard it'));
                }}
              />
            </div>

            <div ref={toolPaletteRef} className="overlay-tools">
              <ToolPalette
                activeTool={activeTool}
                onChange={setActiveTool}
                onImageUpload={() => imageInputRef.current?.click()}
                onAddGenerator={(generatorType) => {
                  dispatch({
                    type: 'add_node',
                    item: createGeneratorItem(generatorType, document.canvas.width, document.canvas.height),
                  });
                }}
              />
            </div>
          </div>
        </div>
      </main>
      </FontMenuProvider>
      </FontImportProvider>

      {libraryOpen ? (
        <DocumentLibraryDialog
          entries={libraryEntries}
          entriesKnown={libraryEntriesKnown}
          previews={libraryPreviews}
          currentDocumentId={documentId}
          currentDocumentHasUnsavedChanges={hasUnsavedChanges}
          onClose={closeLibrary}
          onOpen={(id) => {
            openLibraryDocument(id)
              .then((opened) => {
                if (opened) {
                  closeLibrary();
                }
              })
              .catch(reportFailure('Failed to open the canvas from the library'));
          }}
          onRename={renameLibraryDocument}
          onDelete={(id) => {
            deleteLibraryDocument(id).catch(reportFailure('Failed to delete the canvas from the library'));
          }}
          onDuplicate={(id) => {
            duplicateLibraryDocument(id).catch(reportFailure('Failed to duplicate the canvas'));
          }}
          onExportJson={(id) => {
            exportLibraryDocument(id).catch(reportFailure('Failed to export the canvas'));
          }}
        />
      ) : null}
      {googleFontDialogOpen && googleFontsApiKey ? (
        <GoogleFontImportDialog
          apiKey={googleFontsApiKey}
          existingFamilies={availableFontFamilies}
          bundledFamilies={bundledFontFamilies}
          onClose={closeGoogleFontDialog}
          onImport={(request) => importGoogleFont({ ...request, apiKey: googleFontsApiKey })}
        />
      ) : null}
      {libraryBusy ? <div className="library-busy-overlay" aria-hidden="true" /> : null}
      {leaveRequest ? (
        <UnsavedChangesDialog
          canvasName={leaveRequest.documentName}
          neverSaved={leaveRequest.neverSaved}
          forCopy={leaveRequest.forCopy}
          onAnswer={answerLeaveRequest}
        />
      ) : null}

      <input
        ref={imageInputRef}
        data-testid="image-upload-input"
        hidden
        type="file"
        accept="image/*"
        onChange={(event) => {
          importImageFiles(event.target.files).catch(reportFailure('Failed to import image'));
          event.currentTarget.value = '';
        }}
      />
      <input
        ref={fontInputRef}
        data-testid="font-upload-input"
        hidden
        type="file"
        accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
        onChange={(event) => {
          uploadFont(event.target.files).catch(reportFailure('Failed to add font'));
          event.currentTarget.value = '';
        }}
      />
      <input
        ref={openInputRef}
        data-testid="project-open-input"
        hidden
        type="file"
        accept="application/json,.json"
        onChange={(event) => {
          importProjectFile(event.target.files).catch(reportFailure('Failed to open project'));
          event.currentTarget.value = '';
        }}
      />
    </div>
  );
}
