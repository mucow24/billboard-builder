import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useState } from 'react';

import type { GestureEffect } from './interaction/gestureTypes';
import type { StageHandle } from './interaction/stageTypes';
import { useCanvasInteraction } from './interaction/useCanvasInteraction';
import { PixiCanvasScene } from './stage/PixiCanvasScene';
import { CanvasViewportHud } from './stage/viewport/CanvasViewportHud';
import { buildStageDerivedState } from './stage/stageDerived';
import { buildStageSceneHandlers } from './stage/stageHandlers';
import { resolveHoverOutline, resolveLayerHoverOutline } from './stage/overlays/hoverOutline';
import { useLatestCallbacks } from './stage/useLatestCallbacks';
import { useBareGeneratorHover } from './stage/overlays/useBareGeneratorHover';
import { useCanvasViewport, type FitObstructionRefs } from './stage/viewport/useCanvasViewport';
import { useSettledZoom } from './stage/viewport/useSettledZoom';
import { toOverlayStyle } from './stage/viewport/viewportMath';
import { useEditorStore } from '../state/store';

// The e2e test harness, in a chunk of its own that only a build with
// the switch on has (see `__BB_TEST_HARNESS__` in vite.config.ts).
const TestHarness = __BB_TEST_HARNESS__ ? lazy(() => import('./stage/testHarness/TestHarness')) : null;

export interface CanvasStageProps {
  // Offers the proof kit's capture on `window.__BB_TEST__` (docs/proof-kit.md).
  exposeExportCapture?: boolean;
  showExportBoundsCue?: boolean;
  /** The document library's id of the document in the editor: a switch to another drops a gesture under way. */
  documentId: string;
  // The toolbar, tool palette and inspector panel floating over the stage's
  // edges; Fit keeps the canvas clear of them.
  fitObstructionRefs?: FitObstructionRefs;
  stageRef: React.RefObject<StageHandle | null>;
}

/**
 * A press on the stage can change the selection, and the browser moves focus
 * only after the press has been handled. A field outside the stage that enters
 * its value on blur (the inspector's number boxes) would then enter it for the
 * newly selected item. Taking focus from it first, before the scene sees the
 * press, enters the value for the selection it was edited for.
 */
function commitFocusedField(event: React.PointerEvent<HTMLElement>) {
  const stage = event.currentTarget;
  const active = stage.ownerDocument.activeElement;
  if (
    (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) &&
    !stage.contains(active)
  ) {
    active.blur();
  }
}

function CanvasStageView({
  exposeExportCapture = false,
  showExportBoundsCue = false,
  documentId,
  fitObstructionRefs,
  stageRef,
}: CanvasStageProps) {
  const document = useEditorStore((s) => s.editor.document);
  const activeTool = useEditorStore((s) => s.editor.session.activeTool);
  const selectedNodeIds = useEditorStore((s) => s.editor.session.selectedNodeIds);
  const dispatch = useEditorStore((s) => s.dispatch);
  const selectSingleNode = useEditorStore((s) => s.selectSingleNode);
  const toggleSelectedNode = useEditorStore((s) => s.toggleSelectedNode);
  const setActiveTool = useEditorStore((s) => s.setActiveTool);
  const requestTextEdit = useEditorStore((s) => s.requestTextEdit);
  const updateSelectedItems = useEditorStore((s) => s.updateSelectedItems);
  const selectedPolygonVertex = useEditorStore((s) => s.editor.session.selectedPolygonVertex);
  const setSelectedPolygonVertex = useEditorStore((s) => s.setSelectedPolygonVertex);
  const setCanvasGestureActive = useEditorStore((s) => s.setCanvasGestureActive);
  const layersHoveredNodeId = useEditorStore((s) => s.layersHoveredNodeId);

  const [rendererReady, setRendererReady] = useState(false);

  // The item under the pointer, as the item layer reports it. It changes only
  // on pointer events: when the content moves under a pointer that stays where
  // it is (wheel pan or zoom, undo, paste, reorder), the hover is stale until
  // the pointer next moves. Accepted: the next move puts it right.
  const [hoveredItemId, setHoveredItemId] = useState<string | null>(null);
  const handleItemHoverChange = useCallback(
    (itemId: string, hovering: boolean, pointerTarget?: EventTarget | null) => {
      // Pixi hit-tests every pointer move on the page, also the moves over the
      // panels and the toolbar laid over the canvas, and reports the item
      // beneath them as hovered though no click there would reach it. Only a
      // pointer over the canvas itself hovers an item; from anywhere else the
      // report counts as leaving it.
      const overCanvas = pointerTarget != null && pointerTarget === stageRef.current?.getCanvasElement();
      const hoveringItem = hovering && overCanvas;
      // An item's "out" must not undo the "over" of the item the pointer went to.
      setHoveredItemId((current) => (hoveringItem ? itemId : current === itemId ? null : current));
    },
    [stageRef],
  );

  const viewportState = useCanvasViewport({
    activeTool,
    canvasHeight: document.canvas.height,
    canvasWidth: document.canvas.width,
    documentId,
    fitObstructionRefs,
  });

  // The gesture machine's effects, each the store's or the viewport's own
  // action. The hook calls the newest one.
  const { setPan, zoomStepAround, zoomToViewportBox } = viewportState;
  const run = useCallback(
    (effect: GestureEffect) => {
      switch (effect.kind) {
        case 'select':
          selectSingleNode(effect.nodeId ?? undefined);
          return;
        case 'select-exactly':
          dispatch({ type: 'select_nodes', nodeIds: effect.nodeIds });
          return;
        case 'toggle-select':
          toggleSelectedNode(effect.nodeId);
          return;
        case 'select-vertex':
          setSelectedPolygonVertex(effect.selection);
          return;
        case 'update-item':
          dispatch({ type: 'update_node', itemId: effect.itemId, changes: effect.changes });
          return;
        case 'update-items':
          updateSelectedItems(effect.updates);
          return;
        case 'add-item':
          dispatch({ type: 'insert_nodes', nodes: [effect.item] });
          return;
        case 'set-tool':
          setActiveTool(effect.tool);
          return;
        case 'edit-text':
          requestTextEdit({ itemId: effect.itemId, selectAll: effect.selectAll, afterPress: effect.afterPress });
          return;
        case 'set-pan':
          setPan(effect.pan);
          return;
        case 'zoom-step':
          zoomStepAround(effect.around, effect.zoomOut);
          return;
        case 'zoom-to-box':
          zoomToViewportBox(effect.box);
          return;
      }
    },
    [dispatch, requestTextEdit, selectSingleNode, setActiveTool, setPan, setSelectedPolygonVertex, toggleSelectedNode, updateSelectedItems, zoomStepAround, zoomToViewportBox],
  );

  const { press, view } = useCanvasInteraction({
    tool: activeTool,
    document,
    documentId,
    selectedNodeIds,
    vertexSelection: selectedPolygonVertex,
    spaceHeld: viewportState.spacebarHeld,
    viewport: { zoom: viewportState.zoom, pan: viewportState.pan, size: viewportState.viewportSize },
    readPan: viewportState.getPan,
    stageRef,
    run,
  });

  const { cropMode, renderedItems, renderedSelectedItems, selectedRenderedItem, session, panning, zoomBox } = view;

  // A drag, resize, rotate or marquee, or a crop drag, commits what it
  // started from when it ends: an undo in the middle of it would be written
  // over. Crop mode itself is not a gesture: each crop drag is an undo step
  // of its own, and the session follows the document after an undo.
  const canvasGestureActive = view.gestureActive;
  useEffect(() => {
    setCanvasGestureActive(canvasGestureActive);
  }, [canvasGestureActive, setCanvasGestureActive]);
  useEffect(() => () => setCanvasGestureActive(false), [setCanvasGestureActive]);

  // The page shows the grabbing hand for the whole of a pan, over the panels
  // too: set before the browser paints the render that starts the pan, and
  // reset by whatever ends it (a release, a lost release, a cancel or blur).
  useLayoutEffect(() => {
    if (!panning) {
      return;
    }
    window.document.body.style.cursor = 'grabbing';
    return () => {
      window.document.body.style.cursor = '';
    };
  }, [panning]);

  // The overlay highlights a vertex only on the polygon it belongs to.
  const selectedPolygonVertexIndex =
    selectedPolygonVertex && selectedRenderedItem?.id === selectedPolygonVertex.itemId
      ? selectedPolygonVertex.vertexIndex
      : null;

  const viewport = viewportState;
  // The zoom that text, SVG images and generators are rasterised for.
  const rasterZoom = useSettledZoom(viewport.zoom);

  const canvasBounds = { x: 0, y: 0, width: document.canvas.width, height: document.canvas.height };
  const {
    cropFullImageHandleViewportPoints,
    cropFullImageRotaterViewportPoint,
    cropHandleViewportPoints,
    groupHandleViewportPoints,
    groupOverlayFrame,
    groupRotaterViewportPoint,
    showGroupSelection,
  } = buildStageDerivedState({
    activeTool,
    canvasBounds,
    view,
    zoom: viewport.zoom,
    viewport,
  });

  // Hovering points out what a click would select, so only while a click
  // would select (see resolveHoverOutline).
  const canvasHoverOutline = resolveHoverOutline({
    hoveredItemId,
    renderedItems,
    selectedNodeIds,
    selectedItemIds: renderedSelectedItems.map((item) => item.id),
    canvasBounds,
    activeTool,
    gestureInProgress: Boolean(session),
    cropping: cropMode !== null,
    marqueeInProgress: view.marqueeInProgress,
    panKeyHeld: viewport.spacebarHeld,
  });
  // A Layers row under the pointer points out its node the same way (see
  // resolveLayerHoverOutline). Over the panel the canvas pointer's outline
  // is null, but it can be stale (see hoveredItemId): where both are set,
  // the canvas pointer's wins.
  const layerHoverOutline = resolveLayerHoverOutline({
    hoveredNodeId: layersHoveredNodeId,
    renderedItems,
    selectedNodeIds,
    canvasBounds,
    gestureInProgress: Boolean(session),
    cropping: cropMode !== null,
    marqueeInProgress: view.marqueeInProgress,
  });
  const hoverOutline = canvasHoverOutline ?? layerHoverOutline;
  const handleStageMouseLeave = useCallback(() => {
    setHoveredItemId(null);
  }, []);
  const handleBareCanvasMove = useBareGeneratorHover({
    renderedItems,
    document,
    pan: viewport.pan,
    zoom: viewport.zoom,
    onItemHoverChange: handleItemHoverChange,
  });

  // The Pixi scene commits after the DOM tree, so a press right after a
  // render reaches the handlers it was last given: see useLatestCallbacks.
  // Every handler passed to it that reads the tool, the pan key, the
  // selection, the document or the crop session goes through here. The rest
  // (onItemHoverChange, onStageMouseLeave) never change and read only refs or
  // the newest state.
  const sceneHandlers = useLatestCallbacks({
    ...buildStageSceneHandlers({ zoomInFromWheel: viewport.zoomInFromWheel }),
    press,
  });

  return (
    <div
      className="canvas-stage-screen"
      ref={viewport.viewportRef}
      data-testid="canvas-stage-root"
      // The veil itself is drawn by the scene, over the items only.
      data-export-bounds-cue={showExportBoundsCue ? 'active' : 'inactive'}
      // The node the hover outline is drawn around, if any.
      data-hover-outline={hoverOutline?.nodeId}
      // What it points out: the item under the canvas pointer, or a Layers row's node.
      data-hover-source={canvasHoverOutline ? 'canvas' : layerHoverOutline ? 'layers' : undefined}
      style={{ cursor: viewport.getStageCursor(Boolean(session), { panning, zoomBox }) }}
      onPointerDownCapture={commitFocusedField}
    >
      <CanvasViewportHud
        canvasHeight={document.canvas.height}
        canvasWidth={document.canvas.width}
        onFitCanvas={viewport.fitCanvasToViewport}
        onSetZoom={viewport.setZoomFromHud}
        onStepZoom={viewport.stepZoomFromHud}
        zoom={viewport.zoom}
      />
      <PixiCanvasScene
        ref={stageRef}
        activeTool={activeTool}
        onRendererReady={() => setRendererReady(true)}
        exposeExportCapture={exposeExportCapture}
        selectedPolygonVertexIndex={selectedPolygonVertexIndex}
        view={view}
        document={document}
        groupOverlayFrame={groupOverlayFrame}
        hoverOutline={hoverOutline}
        rasterZoom={rasterZoom}
        onItemHoverChange={handleItemHoverChange}
        onBareCanvasMove={handleBareCanvasMove}
        onPress={sceneHandlers.press}
        onStageMouseLeave={handleStageMouseLeave}
        onStageWheel={sceneHandlers.onStageWheel}
        showFocusVeil={showExportBoundsCue}
        showGroupSelection={showGroupSelection}
        size={viewport.viewportSize}

        spacebarHeld={viewport.spacebarHeld}
        viewportPan={viewport.pan}
        zoom={viewport.zoom}
      />
      {zoomBox ? (
        <div
          className="canvas-zoom-box"
          data-testid="canvas-zoom-box"
          aria-hidden="true"
          style={toOverlayStyle(zoomBox)}
        />
      ) : null}
      {TestHarness ? (
        <Suspense fallback={null}>
          <TestHarness
            cropFullImageHandleViewportPoints={cropFullImageHandleViewportPoints}
            cropFullImageRotaterViewportPoint={cropFullImageRotaterViewportPoint}
            cropHandleViewportPoints={cropHandleViewportPoints}
            groupHandleViewportPoints={groupHandleViewportPoints}
            groupOverlayFrame={groupOverlayFrame}
            groupRotaterViewportPoint={groupRotaterViewportPoint}
            pan={viewport.pan}
            rasterZoom={rasterZoom}
            rendererReady={rendererReady}
            selectedNodeIds={selectedNodeIds}
            stageRef={stageRef}
            view={view}
            viewportSize={viewport.viewportSize}
            zoom={viewport.zoom}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

/**
 * The stage, rendered again only when its own props change (B72). The editor
 * around it is rendered for much that changes nothing here, above all each
 * font that joins the font list as the bundled fonts arrive. What the stage
 * shows comes from its own reads of the store, and its texts draw again by
 * themselves when their fonts arrive (`PixiTextContent`), so a render for the
 * editor's sake would only build the same scene again.
 */
export const CanvasStage = memo(CanvasStageView);
