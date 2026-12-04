import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { StageHandle } from './editor/rendering/interaction/stageTypes';

import { clearError, reportFailure, useAppStatus } from './editor/actions/appStatus';
import {
  answerLeaveRequest,
  deleteLibraryDocument,
  duplicateLibraryDocument,
  exportLibraryDocument,
  importProjectFile,
  loadLibraryPreviews,
  openLibraryDocument,
  renameLibraryDocument,
} from './editor/actions/documentLibrary';
import { useDocumentLibrarySession } from './editor/actions/documentLibrarySession';
import { answerBrokenImages, useBrokenImagesRequest } from './editor/actions/brokenImages';
import { EditorErrorBoundary } from './app/EditorErrorBoundary';
import { readEditorRuntimeFlags } from './app/editorRuntimeFlags';
import { copyPngToClipboard, exportPng, importImageFiles, saveToJson } from './editor/actions/fileActions';
import { importGoogleFont, uploadFont } from './editor/actions/fontActions';
import { useEditorServices } from './app/useEditorServices';
import { useSetAside } from './app/useSetAside';
import { favoriteFontNamesOf, toggleFavoriteFont, useFavorites } from './editor/actions/favorites';
import { useEditorStore } from './editor/state/store';
import { useEditorStartup } from './app/useEditorStartup';
import { useKeyHeld } from './editor/input/useKeyHeld';
import { removeBootShell } from './bootstrapShell';
import { CanvasStage } from './editor/rendering/CanvasStage';
import { getGoogleFontsApiKey } from './editor/fonts/googleFonts/googleFontsApi';
import { prefetchShaper } from './editor/text/shaper';
import { AlertBanner } from './editor/ui/AlertBanner';
import { BrokenImagesDialog } from './editor/ui/BrokenImagesDialog';
import { DocumentLibraryDialog } from './editor/ui/DocumentLibraryDialog';
import { GoogleFontImportDialog } from './editor/ui/GoogleFontImportDialog';
import { SetAsideBanner } from './editor/ui/SetAsideBanner';
import { StartupNotice } from './editor/ui/StartupNotice';
import { UnsavedChangesDialog } from './editor/ui/UnsavedChangesDialog';
import { ToolPalette } from './editor/ui/ToolPalette';
import { Toolbar } from './editor/ui/Toolbar';
import { PropertiesPanel } from './editor/ui/PropertiesPanel';
import { FontImportProvider } from './editor/ui/FontImportContext';
import { FontMenuProvider } from './editor/ui/FontMenuContext';
import { useUnsavedChanges } from './editor/ui/editorHooks';
import { toggleInspectorTab, useShellStore } from './editor/ui/shellStore';
import type { GuideLine } from './editor/document/documentTypes';
import { NO_GUIDES } from './editor/rendering/interaction/gesture';
import { collectLeafItems } from './editor/document/sceneGraph';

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
  const stageRef = useRef<StageHandle | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fontInputRef = useRef<HTMLInputElement | null>(null);
  const openInputRef = useRef<HTMLInputElement | null>(null);
  const [guides, setGuides] = useState<GuideLine[]>(NO_GUIDES);
  const [exportButtonHovered, setExportButtonHovered] = useState(false);
  const [canvasFocusActive, setCanvasFocusActive] = useState(false);
  const boundsKeyHeld = useKeyHeld('f');
  const showExportBoundsCue = canvasFocusActive || exportButtonHovered || boundsKeyHeld;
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
  const libraryEntries = useDocumentLibrarySession((session) => session.entries);
  const libraryEntriesKnown = useDocumentLibrarySession((session) => session.entriesKnown);
  const libraryPreviews = useDocumentLibrarySession((session) => session.previews);
  const libraryBusy = useDocumentLibrarySession((session) => session.busy);
  const leaveRequest = useDocumentLibrarySession((session) => session.leaveRequest);
  const brokenImagesRequest = useBrokenImagesRequest((state) => state.request);

  useEditorServices({
    dialogOpen: libraryOpen || (googleFontDialogOpen && googleFontsApiKey !== null) || brokenImagesRequest !== null,
    fontsReady,
    getRendererHandle,
  });
  const document = useEditorStore((state) => state.editor.document);
  const availableFonts = useEditorStore((state) => state.editor.session.availableFonts);
  const documentId = useDocumentLibrarySession((session) => session.currentId);
  // The app's error surface, which the window's uncaught-error listeners share.
  const errorMessage = useAppStatus((status) => status.errorMessage);
  const autosave = useAppStatus((status) => status.autosave);
  const setAside = useSetAside();
  const autosaveFailure = setAside.autosaveEnabled && autosave.state === 'failed' ? autosave.reason : null;
  const favoriteFonts = useFavorites((state) => state.favoriteFonts);
  const favoriteFontNames = useMemo(() => favoriteFontNamesOf(favoriteFonts), [favoriteFonts]);

  const inspectorTab = useShellStore((state) => state.inspector.tab);
  // The name of the open document is not part of its unsaved changes.
  const { hasUnsavedChanges } = useUnsavedChanges();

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
    setGuides(NO_GUIDES);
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
    // SVG export needs the text shaper, a download of its own: start it as
    // soon as the export menu is reached for.
    if (active) prefetchShaper();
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
          exposeExportCapture={runtimeFlags.exposeExportCapture}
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
            canvasFocusActive={canvasFocusActive}
            onCanvasFocusToggle={handleCanvasFocusToggle}
            onExportPng={() => exportPng(stageRef.current)}
            onExportToClipboard={() => copyPngToClipboard(stageRef.current)}
            onExportIntentChange={handleExportIntentChange}
            onLoadFromJson={() => openInputRef.current?.click()}
            onLoadFromLibrary={openLibrary}
            inspectorPanelRef={inspectorPanelRef}
            inspectorPanel={
              <PropertiesPanel
                activeTab={inspectorTab}
                onOpenProperties={() => toggleInspectorTab('properties')}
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
                records={setAside.records}
                autosaveHeldBy={setAside.autosaveHeldBy}
                onDownload={(id) => {
                  setAside.download(id).catch(reportFailure('Failed to download it'));
                }}
                onDiscard={(id) => {
                  setAside.discard(id).catch(reportFailure('Failed to discard it'));
                }}
              />
            </div>

            <div ref={toolPaletteRef} className="overlay-tools">
              <ToolPalette onImageUpload={() => imageInputRef.current?.click()} />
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
      {brokenImagesRequest ? (
        <BrokenImagesDialog
          request={brokenImagesRequest}
          onAnswer={(answer) => {
            answerBrokenImages(answer).catch(reportFailure('Failed to remove the broken images'));
          }}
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
