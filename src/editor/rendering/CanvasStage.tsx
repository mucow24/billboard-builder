import { useCallback, useEffect, useState } from 'react';

import type {
  CanvasItem,
  GuideLine,
} from '../document/documentTypes';
import {
} from './interactionGeometry';
import type { CanvasRendererHandle } from './renderer/canvasRendererTypes';
import { useCanvasInteractionSession } from './useCanvasInteractionSession';
import { PixiCanvasScene } from './stage/PixiCanvasScene';
import { CanvasTestHooks } from './stage/CanvasTestHooks';
import { CanvasViewportHud } from './stage/CanvasViewportHud';
import { buildStageDerivedState } from './stage/stageDerived';
import { buildStageSceneHandlers } from './stage/stageHandlers';
import { resolveHoverOutline } from './stage/hoverOutline';
import { useCanvasDebugSnapshot } from './stage/useCanvasDebugSnapshot';
import { useLatestCallbacks } from './stage/useLatestCallbacks';
import type { ItemPressMode } from './stage/PixiItemLayer';
import { useCanvasViewport, type FitObstructionRefs } from './stage/useCanvasViewport';
import { useSettledZoom } from './stage/useSettledZoom';
import { toOverlayStyle } from './stage/viewportMath';
import { useEditorStore } from '../state/store';

import { NOOP } from './noop';

export interface CanvasStageProps {
  debugMode?: boolean;
  showCanvasTestHooks?: boolean;
  showExportBoundsCue?: boolean;
  guides: GuideLine[];
  onGuidesChange: (guides: GuideLine[]) => void;
  // The toolbar, tool palette and inspector panel floating over the stage's
  // edges; Fit keeps the canvas clear of them.
  fitObstructionRefs?: FitObstructionRefs;
  stageRef: React.RefObject<CanvasRendererHandle | null>;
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

export function CanvasStage({
  debugMode = false,
  showCanvasTestHooks = false,
  showExportBoundsCue = false,
  guides,
  onGuidesChange,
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
  const updateSelectedItems = useEditorStore((s) => s.updateSelectedItems);
  const selectedPolygonVertex = useEditorStore((s) => s.editor.session.selectedPolygonVertex);
  const setSelectedPolygonVertex = useEditorStore((s) => s.setSelectedPolygonVertex);
  const setCanvasGestureActive = useEditorStore((s) => s.setCanvasGestureActive);

  const onUpdateItem = useCallback(
    (itemId: string, changes: Partial<CanvasItem>) => {
      dispatch({ type: 'update_node', itemId, changes });
    },
    [dispatch],
  );

  const onAddItem = useCallback(
    (item: CanvasItem) => {
      dispatch({ type: 'add_node', item });
    },
    [dispatch],
  );

  const onSelectNodes = useCallback(
    (nodeIds: string[]) => {
      dispatch({ type: 'select_nodes', nodeIds });
    },
    [dispatch],
  );

  const [lastTestHookEvent, setLastTestHookEvent] = useState<string | null>(null);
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
      const overCanvas = pointerTarget != null && pointerTarget === stageRef.current?.getContainerElement();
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
    fitObstructionRefs,
    onZoomToolGestureEnd: () => setActiveTool('select'),
  });

  const {
    beginGroupDrag,
    beginGroupResize,
    beginGroupRotate,
    commitCropSession,
    beginCropFullResize,
    beginCropFullRotate,
    beginCropPan,
    beginCropResize,
    beginPolygonEdgeInsert,
    beginPolygonVertexHandle,
    beginResize,
    beginRotate,
    cropSession,
    handleItemDoubleClick,
    handleItemPointerDown,
    handleStageMouseDown,
    handleStagePointerMove,
    handleStageMouseUp,
    nodeClientRect,
    renderedGroupBounds,
    renderedSelectionFrame,
    renderedItems,
    renderedSelectedItems = [],
    selectedDocumentItem,
    lastDrilldownSource,
    marqueeInProgress = false,
    selectedNode,
    selectedRenderedItem,
    selectionHasGenerator = false,
    selectionLocked = false,
    session,
    subgroupOutlineFrames = [],
  } = useCanvasInteractionSession({
    activeTool,
    document,
    selectedNodeIds,
    onGuidesChange,
    onSelectNode: selectSingleNode,
    onSelectNodes,
    onToggleSelectNode: toggleSelectedNode,
    onUpdateItem,
    onUpdateItems: updateSelectedItems,
    onAddItem,
    onSetActiveTool: setActiveTool,
    onSelectPolygonVertex: setSelectedPolygonVertex,
    stageRef: stageRef,
    viewport: viewportState.viewport,
  });

  // A drag, resize, rotate or marquee, or a crop drag, commits what it
  // started from when it ends: an undo in the middle of it would be written
  // over. Crop mode itself is not a gesture: each crop drag is an undo step
  // of its own, and the session follows the document after an undo.
  const canvasGestureActive = session !== null || Boolean(cropSession?.activeInteraction);
  useEffect(() => {
    setCanvasGestureActive(canvasGestureActive);
  }, [canvasGestureActive, setCanvasGestureActive]);
  useEffect(() => () => setCanvasGestureActive(false), [setCanvasGestureActive]);

  // The overlay highlights a vertex only on the polygon it belongs to.
  const selectedPolygonVertexIndex =
    selectedPolygonVertex && selectedRenderedItem?.id === selectedPolygonVertex.itemId
      ? selectedPolygonVertex.vertexIndex
      : null;

  const viewport = viewportState;
  // The zoom that text, SVG images and generators are rasterised for.
  const rasterZoom = useSettledZoom(viewport.zoom);

  const previewItem = session && 'previewItem' in session ? session.previewItem : null;
  // A locked selection can't be transformed, so it gets no handles; neither
  // does one with a generator in it, which always fills the canvas. A
  // marquee selects as it is dragged out; until release its selection gets
  // none either, so handles don't pop in and out under the pointer (or swap
  // its cursor) mid-drag.
  const hideTransformHandles = selectionLocked || selectionHasGenerator || marqueeInProgress;
  const canvasBounds = { x: 0, y: 0, width: document.canvas.width, height: document.canvas.height };
  const {
    cropFullImageHandleViewportPoints,
    cropFullImageRotaterViewportPoint,
    cropHandleViewportPoints,
    groupHandleViewportPoints,
    groupOverlayFrame,
    groupOverlayViewportRect,
    groupRotaterViewportPoint,
    marqueeViewportRect,
    selectedItemViewportRect,
    selectedLineHandleRects,
    selectedShapeHandleRects,
    showGroupInteractionHooks,
  } = buildStageDerivedState({
    activeTool,
    canvasBounds,
    renderedGroupBounds,
    renderedSelectedItems,
    renderedSelectionFrame,
    selectedRenderedItem,
    hideTransformHandles,
    session: session as never,
    cropSession: cropSession as never,
    zoom: viewport.zoom,
    viewport,
  });

  // Hovering points out what a click would select, so only while a click
  // would select (see resolveHoverOutline).
  const hoverOutline = resolveHoverOutline({
    hoveredItemId,
    renderedItems,
    selectedNodeIds,
    selectedItemIds: renderedSelectedItems.map((item) => item.id),
    canvasBounds,
    activeTool,
    gestureInProgress: Boolean(session),
    cropping: Boolean(cropSession),
    marqueeInProgress,
    panKeyHeld: viewport.spacebarHeld,
  });
  const { handleStagePointerLeave } = viewport;
  const handleStageMouseLeave = useCallback(() => {
    setHoveredItemId(null);
    handleStagePointerLeave();
  }, [handleStagePointerLeave]);

  // The Pixi scene commits after the DOM tree, so a press right after a
  // render reaches the handlers it was last given: see useLatestCallbacks.
  // Every handler passed to it that reads the tool, the pan key, the
  // selection, the document or the crop session goes through here. The rest
  // (onItemHoverChange, onStageMouseLeave, startPanDrag, toCanvasPointer)
  // never change and read only refs or the newest state.
  const sceneHandlers = useLatestCallbacks({
    ...buildStageSceneHandlers({
      activeTool,
      handleScenePointerUp: viewport.handleStagePointerUp,
      handleStageMouseDown,
      handleStagePointerMove,
      handleStageMouseUp,
      hasActiveSession: Boolean(session),
      isPanGesture: viewport.isPanGesture,
      startPanDrag: viewport.startPanDrag,
      startZoomToolGesture: viewport.startZoomToolGesture,
      zoomInFromWheel: viewport.zoomInFromWheel,
    }),
    beginCropFullResize,
    beginCropFullRotate,
    beginCropPan,
    beginCropResize,
    beginGroupResize,
    beginGroupRotate,
    beginPolygonEdgeInsert,
    beginPolygonVertexHandle,
    beginResize,
    beginRotate,
    commitCropSession,
    handleItemDoubleClick,
    handleItemPointerDown,
    readItemPressMode: (): ItemPressMode =>
      activeTool !== 'select' ? 'canvas' : viewport.spacebarHeld ? 'pan' : 'item',
    // A press on a selection handle pans or zooms instead of transforming
    // while the Hand or Zoom tool is active, or Space is held with no gesture
    // under way (as `isPanGesture` decides for presses elsewhere).
    readHandlesLive: (): boolean =>
      activeTool !== 'pan' && activeTool !== 'zoom' && !(viewport.spacebarHeld && !session),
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
      style={{ cursor: viewport.getStageCursor(Boolean(session)) }}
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
        beginCropFullResize={sceneHandlers.beginCropFullResize}
        beginCropFullRotate={sceneHandlers.beginCropFullRotate}
        beginCropPan={sceneHandlers.beginCropPan}
        beginCropResize={sceneHandlers.beginCropResize}
        commitCropSession={sceneHandlers.commitCropSession}
        beginGroupResize={sceneHandlers.beginGroupResize}
        beginGroupRotate={sceneHandlers.beginGroupRotate}
        beginPolygonVertexHandle={sceneHandlers.beginPolygonVertexHandle}
        beginPolygonEdgeInsert={sceneHandlers.beginPolygonEdgeInsert}
        selectedPolygonVertexIndex={selectedPolygonVertexIndex}
        beginResize={sceneHandlers.beginResize}
        beginRotate={sceneHandlers.beginRotate}
        cropSession={cropSession as never}
        document={document}
        groupOverlayFrame={groupOverlayFrame}
        guides={guides}
        handleItemDoubleClick={sceneHandlers.handleItemDoubleClick}
        handleItemPointerDown={sceneHandlers.handleItemPointerDown}
        hoverOutline={hoverOutline}
        rasterZoom={rasterZoom}
        onItemHoverChange={handleItemHoverChange}
        onStageMouseDown={sceneHandlers.onStageMouseDown}
        readItemPressMode={sceneHandlers.readItemPressMode}
        readHandlesLive={sceneHandlers.readHandlesLive}
        onStageMouseLeave={handleStageMouseLeave}
        onStageMouseMove={sceneHandlers.onStageMouseMove}
        onStageMouseUp={sceneHandlers.onStageMouseUp}
        onStageWheel={sceneHandlers.onStageWheel}
        renderedItems={renderedItems}
        renderedSelectedItems={renderedSelectedItems}
        selectedRenderedItem={selectedRenderedItem}
        hideTransformHandles={hideTransformHandles}
        session={session as never}
        showFocusVeil={showExportBoundsCue}
        showGroupSelection={showGroupInteractionHooks}
        size={viewport.viewportSize}

        spacebarHeld={viewport.spacebarHeld}
        startPanDrag={viewport.startPanDrag}
        toCanvasPointer={viewport.toCanvasPointer}
        viewportPan={viewport.pan}
        zoom={viewport.zoom}
      />
      {viewport.zoomBox ? (
        <div
          className="canvas-zoom-box"
          data-testid="canvas-zoom-box"
          aria-hidden="true"
          style={toOverlayStyle(viewport.zoomBox)}
        />
      ) : null}
      {debugMode ? (
        <CanvasStageDebug
          beginGroupDrag={beginGroupDrag}
          beginGroupResize={beginGroupResize}
          beginGroupRotate={beginGroupRotate}
          cropFullImageHandleViewportPoints={cropFullImageHandleViewportPoints}
          cropFullImageRotaterViewportPoint={cropFullImageRotaterViewportPoint}
          cropHandleViewportPoints={cropHandleViewportPoints}
          cropSession={cropSession as never}
          groupHandleViewportPoints={groupHandleViewportPoints}
          groupOverlayFrame={groupOverlayFrame}
          guideCount={guides.length}
          groupOverlayViewportRect={groupOverlayViewportRect}
          groupRotaterViewportPoint={groupRotaterViewportPoint}
          lastTestHookEvent={lastTestHookEvent}
          lastDrilldownSource={lastDrilldownSource}
          marqueeViewportRect={marqueeViewportRect}
          nodeClientRect={nodeClientRect}
          pan={viewport.pan}
          previewItem={previewItem}
          rasterZoom={rasterZoom}
          renderedItems={renderedItems}
          renderedSelectedItems={renderedSelectedItems}
          selectedDocumentItem={selectedDocumentItem}
          selectedNodeIds={selectedNodeIds}
          selectedItemViewportRect={selectedItemViewportRect}
          selectedLineHandleRects={selectedLineHandleRects}
          selectedNode={selectedNode as Parameters<typeof useCanvasDebugSnapshot>[0]['selectedNode']}
          selectedRenderedItem={selectedRenderedItem}
          selectedShapeHandleRects={selectedShapeHandleRects}
          session={session as never}
          rendererReady={rendererReady}
          showGroupInteractionHooks={showGroupInteractionHooks}
          stageRef={stageRef}
          startPanDrag={viewport.startPanDrag}
          subgroupOutlineFrames={subgroupOutlineFrames}
          viewportRef={viewport.viewportRef}
          viewportSize={viewport.viewportSize}
          zoom={viewport.zoom}
        />
      ) : null}
      {showCanvasTestHooks ? (
        <CanvasTestHooks
          beginCropFullResize={beginCropFullResize}
          beginCropFullRotate={beginCropFullRotate}
          beginCropPan={beginCropPan}
          beginCropResize={beginCropResize}
          beginGroupDrag={beginGroupDrag}
          beginGroupResize={beginGroupResize}
          beginGroupRotate={beginGroupRotate}
          beginPolygonVertexHandle={beginPolygonVertexHandle}
          beginResize={beginResize}
          beginRotate={beginRotate}
          cropFullImageHandleViewportPoints={cropFullImageHandleViewportPoints}
          cropFullImageRotaterViewportPoint={cropFullImageRotaterViewportPoint}
          cropHandleViewportPoints={cropHandleViewportPoints}
          cropSession={cropSession as never}
          getViewportPointerFromClient={viewport.getViewportPointerFromClient}
          groupHandleViewportPoints={groupHandleViewportPoints}
          groupOverlayFrame={groupOverlayFrame}
          groupOverlayViewportRect={groupOverlayViewportRect}
          groupRotaterViewportPoint={groupRotaterViewportPoint}
          handleItemPointerDown={handleItemPointerDown}
          marqueeViewportRect={marqueeViewportRect}
          onTestEvent={debugMode ? setLastTestHookEvent : NOOP}
          selectedItemViewportRect={selectedItemViewportRect}
          selectedLineHandleRects={selectedLineHandleRects}
          selectedRenderedItem={selectedRenderedItem}
          selectedShapeHandleRects={selectedShapeHandleRects}
          session={session as never}
          showGroupInteractionHooks={showGroupInteractionHooks}
          spacebarHeld={viewport.spacebarHeld}
          startPanDrag={viewport.startPanDrag}
          toCanvasPointer={viewport.toCanvasPointer}
          toViewportRect={viewport.toViewportRect}
        />
      ) : null}
    </div>
  );
}

function CanvasStageDebug({
  beginGroupDrag,
  beginGroupResize,
  beginGroupRotate,
  cropFullImageHandleViewportPoints,
  cropFullImageRotaterViewportPoint,
  cropHandleViewportPoints,
  cropSession,
  groupHandleViewportPoints,
  groupOverlayFrame,
  groupOverlayViewportRect,
  groupRotaterViewportPoint,
  lastTestHookEvent,
  lastDrilldownSource,
  marqueeViewportRect,
  nodeClientRect,
  pan,
  previewItem,
  rasterZoom,
  renderedItems,
  renderedSelectedItems,
  selectedDocumentItem,
  selectedNodeIds,
  selectedItemViewportRect,
  selectedLineHandleRects,
  selectedNode,
  rendererReady,
  selectedRenderedItem,
  selectedShapeHandleRects,
  session,
  showGroupInteractionHooks,
  stageRef,
  startPanDrag,
  subgroupOutlineFrames,
  viewportRef,
  viewportSize,
  zoom,
  guideCount,
}: Parameters<typeof useCanvasDebugSnapshot>[0] & { guideCount: number }) {
  const debugInfo = useCanvasDebugSnapshot({
    beginGroupDrag,
    beginGroupResize,
    beginGroupRotate,
    cropFullImageHandleViewportPoints,
    cropFullImageRotaterViewportPoint,
    cropHandleViewportPoints,
    cropSession,
    groupHandleViewportPoints,
    groupOverlayFrame,
    groupOverlayViewportRect,
    groupRotaterViewportPoint,
    lastTestHookEvent,
    marqueeViewportRect,
    nodeClientRect,
    pan,
    previewItem,
    rasterZoom,
    renderedItems,
    renderedSelectedItems,
    rendererReady,
    selectedDocumentItem,
    lastDrilldownSource,
    selectedNodeIds,
    selectedItemViewportRect,
    selectedLineHandleRects,
    selectedNode,
    selectedRenderedItem,
    selectedShapeHandleRects,
    session,
    showGroupInteractionHooks,
    stageRef,
    startPanDrag,
    subgroupOutlineFrames,
    viewportRef,
    viewportSize,
    zoom,
  });

  return (
    <div className="canvas-debug" aria-hidden="true">
      <pre data-testid="stage-debug">{JSON.stringify(debugInfo)}</pre>
      <pre data-testid="selected-item-debug">{JSON.stringify(debugInfo)}</pre>
      <pre data-testid="guide-count">{guideCount}</pre>
    </div>
  );
}
