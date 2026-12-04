import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Application, extend, type ApplicationRef } from '@pixi/react';
import { Container, Graphics, Rectangle, Sprite, Text, TextureSource, TilingSprite } from 'pixi.js';
import type { Container as PixiContainer, FederatedPointerEvent, FederatedWheelEvent } from 'pixi.js';

import type {
  CanvasItem,
  CanvasTool,
  GeneratorCanvasItem,
  GuideLine,
  ProjectDocument,
} from '../../document/documentTypes';
import { localToStage, type Point, type ResizeHandle } from '../interactionGeometry';
import type { PointerGestureSource } from '../interactionSession';
import type { RenderableCanvasItem } from '../renderAdapter';
import type { CanvasPointerEvent, CanvasRendererHandle } from '../renderer/canvasRendererTypes';
import { normalizePixiEvent } from '../renderer/normalizePixiEvent';
import { createPixiRendererHandle } from '../renderer/pixiRendererHandle';

import { PixiImageCropContent, PixiImageCropOverlay } from './PixiImageCropOverlay';
import { PixiItemLayer } from './PixiItemLayer';
import type { ItemPressMode } from './PixiItemLayer';
import { CHECKERBOARD_ALPHA, CHECKERBOARD_TILE_SCALE, getCheckerboardTile } from './checkerboardTile';
import { useExportCapture } from './exportCapture';
import { useRendererStats } from './rendererStats';
import { trackPresses, type ItemPress } from './itemDoubleClick';
import { useWheelKeptFromPage } from './keepWheelFromPage';
import { PixiHoverOutline, PixiSelectionOverlay } from './PixiSelectionOverlay';
import type { HoverOutline } from './hoverOutline';
import { BACKDROP_SIZE, CANVAS_SURFACE_FILL } from './renderConstants';
import { useDevicePixelRatio } from './useDevicePixelRatio';
import { useFocusVeil } from './useFocusVeil';

// Register PixiJS components for @pixi/react's JSX.
extend({ Container, Graphics, Sprite, Text, TilingSprite });

const CHECKERBOARD_TILE_SCALE_POINT = { x: CHECKERBOARD_TILE_SCALE, y: CHECKERBOARD_TILE_SCALE };

// Enable mipmaps for all textures (text, images, generators).
// Without mipmaps, zooming out causes heavy minification artifacts because the
// GPU skips most texels.  Mipmaps provide pre-averaged versions at every
// power-of-two size so minification filtering stays smooth.
TextureSource.defaultOptions.autoGenerateMipmaps = true;

interface PixiCanvasSceneProps {
  activeTool: CanvasTool;
  /** Optional callback fired once Pixi `<Application>` has finished init. */
  onRendererReady?: () => void;
  beginCropFullResize: (handle: ResizeHandle, pointer: Point, source?: PointerGestureSource) => void;
  beginCropFullRotate: (pointer: Point, source?: PointerGestureSource) => void;
  beginCropPan: (pointer: Point, source?: PointerGestureSource) => void;
  beginCropResize: (handle: ResizeHandle, pointer: Point, source?: PointerGestureSource) => void;
  beginGroupResize: (handle: ResizeHandle, pointer: Point, source?: PointerGestureSource) => void;
  beginGroupRotate: (pointer: Point, source?: PointerGestureSource) => void;
  beginPolygonVertexHandle: (
    item: Extract<CanvasItem, { kind: 'polygon' }>,
    vertexIndex: number,
    pointer: Point,
    source?: PointerGestureSource,
  ) => void;
  beginPolygonEdgeInsert: (
    item: Extract<CanvasItem, { kind: 'polygon' }>,
    edgeIndex: number,
    pointer: Point,
    source?: PointerGestureSource,
  ) => void;
  selectedPolygonVertexIndex: number | null;
  beginResize: (
    item: Exclude<CanvasItem, GeneratorCanvasItem>,
    handle: ResizeHandle,
    pointer: Point,
    source?: PointerGestureSource,
  ) => void;
  beginRotate: (
    item: Exclude<CanvasItem, GeneratorCanvasItem>,
    pointer: Point,
    source?: PointerGestureSource,
  ) => void;
  commitCropSession: () => boolean;
  cropSession: {
    itemId: string;
    previewItem: Extract<CanvasItem, { kind: 'image' }>;
    fullImageItem: Extract<CanvasItem, { kind: 'image' }>;
  } | null;
  document: ProjectDocument;
  groupOverlayFrame: {
    bounds: { x: number; y: number; width: number; height: number };
    rotation: number;
  } | null;
  guides: GuideLine[];
  handleItemDoubleClick: (item: CanvasItem) => void;
  /** Outline of what a click at the pointer would select, or null for none. */
  hoverOutline: HoverOutline | null;
  onItemHoverChange: (itemId: string, hovering: boolean, pointerTarget?: EventTarget | null) => void;
  handleItemPointerDown: (
    item: CanvasItem,
    selectionNodeId: string,
    pointer: Point,
    shiftKey: boolean,
    nativeEvent?: MouseEvent,
  ) => void;
  onStageMouseDown: (event: CanvasPointerEvent) => void;
  /** What a press on an item is for, as the editor is now (see ItemPressMode). */
  readItemPressMode: () => ItemPressMode;
  /**
   * Whether a press on a selection handle is the handle's, as the editor is
   * now: not while the Hand or Zoom tool is on, or Space is held with no
   * gesture under way.
   */
  readHandlesTakePress: () => boolean;
  onStageMouseLeave: () => void;
  onStageMouseMove: (event: CanvasPointerEvent) => void;
  onStageMouseUp: (event: CanvasPointerEvent) => void;
  onStageWheel: (event: CanvasPointerEvent) => void;
  renderedItems: RenderableCanvasItem[];
  renderedSelectedItems: RenderableCanvasItem[];
  selectedRenderedItem: RenderableCanvasItem | null;
  /** Draw the selection as outlines only: it is locked, or a marquee is still selecting it. */
  hideTransformHandles: boolean;
  /** Blur and darken the items outside the canvas (canvas focus). */
  showFocusVeil?: boolean;
  session: {
    kind: string;
    tool?: string;
    pointerStart?: { x: number; y: number };
    currentPointer?: { x: number; y: number };
    previewItem?: {
      kind: string;
      x: number;
      y: number;
      width: number;
      height: number;
    };
  } | null;
  showGroupSelection: boolean;
  size: { width: number; height: number };
  spacebarHeld: boolean;
  startPanDrag: (pointer: Point) => void;
  toCanvasPointer: (pointer: Point) => Point;
  viewportPan: { x: number; y: number };
  zoom: number;
  /** The zoom that text, SVG images and generators are rasterised for (see `useSettledZoom`). */
  rasterZoom: number;
  /** Offer the proof kit's capture on `window.__BB_TEST__` (see `exportCapture`): the test harness only. */
  exposeExportCapture?: boolean;
}

export const PixiCanvasScene = forwardRef<CanvasRendererHandle, PixiCanvasSceneProps>(
  function PixiCanvasScene(
    {
      activeTool,
      onRendererReady,
      beginCropFullResize,
      beginCropFullRotate,
      beginCropPan,
      beginCropResize,
      beginGroupResize,
      beginGroupRotate,
      beginPolygonVertexHandle,
      beginPolygonEdgeInsert,
      selectedPolygonVertexIndex,
      beginResize,
      beginRotate,
      commitCropSession,
      cropSession,
      document: doc,
      groupOverlayFrame,
      guides,
      handleItemDoubleClick,
      handleItemPointerDown,
      hoverOutline,
      onItemHoverChange,
      onStageMouseDown,
      readItemPressMode,
      readHandlesTakePress,
      onStageMouseLeave,
      onStageMouseMove,
      onStageMouseUp,
      onStageWheel,
      renderedItems,
      renderedSelectedItems,
      selectedRenderedItem,
      hideTransformHandles,
      session,
      showFocusVeil = false,
      showGroupSelection,
      size,
      spacebarHeld,
      startPanDrag,
      toCanvasPointer,
      viewportPan,
      zoom,
      rasterZoom,
      exposeExportCapture = false,
    },
    ref,
  ) {
    const appRef = useRef<ApplicationRef>(null);
    const exportContainerRef = useRef<PixiContainer>(null);
    const [rendererReady, setRendererReady] = useState(false);

    useImperativeHandle(ref, () => createPixiRendererHandle(appRef, exportContainerRef), []);

    // Keep the renderer sized to the viewport, at the screen's pixel density
    // (which a browser zoom or a move to another monitor changes).  @pixi/react's
    // app.init() is async, so the renderer may not exist when this effect first
    // fires.  The rendererReady flag (set by onInit) re-triggers the effect once
    // init completes so the resize is never missed.
    const devicePixelRatio = useDevicePixelRatio();
    useEffect(() => {
      const app = appRef.current?.getApplication();
      if (app?.renderer) {
        app.renderer.resize(size.width, size.height, devicePixelRatio);
      }
    }, [size.width, size.height, devicePixelRatio, rendererReady]);

    // --- Double-clicks ---------------------------------------------------------
    // PixiJS federated events have no dblclick, so the item layer and the crop
    // overlay pair presses themselves (see itemDoubleClick.ts). One record for
    // both: the last press that may still be the first half of a double-click,
    // and how many presses the page has seen.
    const lastClickRef = useRef<ItemPress | null>(null);
    const pressSerialRef = useRef(0);
    useEffect(() => trackPresses(window, lastClickRef, pressSerialRef), []);
    useWheelKeptFromPage(appRef, rendererReady);

    // --- Federated event wrappers -------------------------------------------
    // @pixi/react sets event handlers as `container.onwheel = fn` properties.
    // PixiJS calls these properties during ALL propagation phases (capture,
    // at-target, bubble).  When the cursor is over a child display object the
    // handler fires twice — once in capture and once in bubble.  Skip the
    // capture phase so every handler fires exactly once.
    const handleMouseDown = useCallback(
      (e: FederatedPointerEvent) => {
        if (e.eventPhase === e.CAPTURING_PHASE) return;
        onStageMouseDown(normalizePixiEvent(e));
      },
      [onStageMouseDown],
    );
    const handleMouseMove = useCallback(
      (e: FederatedPointerEvent) => {
        if (e.eventPhase === e.CAPTURING_PHASE) return;
        onStageMouseMove(normalizePixiEvent(e));
      },
      [onStageMouseMove],
    );
    const handleMouseUp = useCallback(
      (e: FederatedPointerEvent) => {
        if (e.eventPhase === e.CAPTURING_PHASE) return;
        onStageMouseUp(normalizePixiEvent(e));
      },
      [onStageMouseUp],
    );
    const handleWheel = useCallback(
      (e: FederatedWheelEvent) => {
        if (e.eventPhase === e.CAPTURING_PHASE) return;
        onStageWheel(normalizePixiEvent(e));
      },
      [onStageWheel],
    );
    // A press on an item under another tool than Select is the canvas's:
    // the stage handler gets it as a press on the canvas surface.
    const handleItemCanvasPress = useCallback(
      (e: FederatedPointerEvent) => onStageMouseDown({ ...normalizePixiEvent(e), isCanvasSurface: true }),
      [onStageMouseDown],
    );
    const handleMouseLeave = useCallback(
      () => onStageMouseLeave(),
      [onStageMouseLeave],
    );

    // A press on a selection handle pans or zooms instead of transforming
    // while the Hand or Zoom tool is active, or Space is held with no gesture
    // under way (as `isPanGesture` decides for presses elsewhere). That is
    // decided when the press comes (readHandlesTakePress): this render's
    // answer would lag behind a tool change or a press of Space, so it only
    // picks the handles' cursor. A middle press pans whatever the tool: the
    // handles pass it on themselves.
    const handlesInteractive =
      activeTool !== 'pan' && activeTool !== 'zoom' && !(spacebarHeld && !session);
    const passHandlePress = useCallback(
      (e: FederatedPointerEvent) => {
        if (readHandlesTakePress()) return false;
        e.stopPropagation();
        onStageMouseDown(normalizePixiEvent(e));
        return true;
      },
      [onStageMouseDown, readHandlesTakePress],
    );

    // --- Filter cropped item out of normal rendering -----------------------
    const sceneItems = cropSession
      ? renderedItems.filter((item) => item.id !== cropSession.itemId)
      : renderedItems;
    useExportCapture({
      enabled: exposeExportCapture,
      appRef,
      exportContainerRef,
      items: sceneItems,
      rasterZoom,
      devicePixelRatio,
    });
    useRendererStats({ enabled: exposeExportCapture, appRef, rendererReady });

    // --- Drawing callbacks ------------------------------------------------
    const canvasWidth = doc.canvas.width;
    const canvasHeight = doc.canvas.height;
    const background = doc.background;

    const drawBackdrop = useCallback(
      (g: Graphics) => {
        g.clear();
        g.rect(-BACKDROP_SIZE / 2, -BACKDROP_SIZE / 2, BACKDROP_SIZE, BACKDROP_SIZE);
        g.fill({ color: 0x000000, alpha: 0.001 });
      },
      [],
    );

    const drawCanvasBorder = useCallback(
      (g: Graphics) => {
        g.clear();
        // Glow/shadow border (cosmetic)
        g.rect(0, 0, canvasWidth, canvasHeight);
        g.stroke({ color: 0x80b0ff, alpha: 0.18, width: 1 });
      },
      [canvasWidth, canvasHeight],
    );

    const drawCanvasBackground = useCallback(
      (g: Graphics) => {
        g.clear();
        g.rect(0, 0, canvasWidth, canvasHeight);
        g.fill(CANVAS_SURFACE_FILL);
        g.stroke({ color: 0x000000, alpha: 0.14, width: 1 });
      },
      [canvasWidth, canvasHeight],
    );

    const drawBackground = useCallback(
      (g: Graphics) => {
        g.clear();
        g.rect(0, 0, canvasWidth, canvasHeight);
        g.fill(background);
      },
      [canvasWidth, canvasHeight, background],
    );

    // --- Marquee preview (during drag-select) --------------------------------
    const isMarquee = session?.kind === 'marquee';
    const mStart = isMarquee ? session.pointerStart : null;
    const mCurrent = isMarquee ? session.currentPointer : null;
    const marqueeRect = useMemo(() => {
      if (!mStart || !mCurrent) return null;
      return {
        x: Math.min(mStart.x, mCurrent.x),
        y: Math.min(mStart.y, mCurrent.y),
        w: Math.max(1, Math.abs(mCurrent.x - mStart.x)),
        h: Math.max(1, Math.abs(mCurrent.y - mStart.y)),
      };
    }, [mStart, mCurrent]);

    const drawMarquee = useCallback(
      (g: Graphics) => {
        g.clear();
        if (!marqueeRect) return;
        g.rect(marqueeRect.x, marqueeRect.y, marqueeRect.w, marqueeRect.h);
        g.fill({ color: 0x38bdf8, alpha: 0.08 });
        g.stroke({ color: 0x7dd3fc, width: 1.5 });
      },
      [marqueeRect],
    );

    // --- Text-create preview rect --------------------------------------------
    // Rectangles/ellipses/ngons have a visible fill while being dragged out, but
    // a fresh text item only renders glyphs — without an outline the user can't
    // see the bounds they're defining. Render a faint outline matching the
    // marquee styling so the drag has visible feedback.
    const textCreateRect = useMemo(() => {
      if (session?.kind !== 'create') return null;
      const preview = session.previewItem;
      if (!preview || preview.kind !== 'text') return null;
      if (preview.width <= 0 || preview.height <= 0) return null;
      return { x: preview.x, y: preview.y, w: preview.width, h: preview.height };
    }, [session]);

    const drawTextCreate = useCallback(
      (g: Graphics) => {
        g.clear();
        if (!textCreateRect) return;
        g.rect(textCreateRect.x, textCreateRect.y, textCreateRect.w, textCreateRect.h);
        g.stroke({ color: 0x7dd3fc, width: 1.5 / (zoom > 0 ? zoom : 1) });
      },
      [textCreateRect, zoom],
    );

    // --- Guide lines ---------------------------------------------------------
    const nz = zoom > 0 ? zoom : 1;
    const guideStrokeWidth = 1 / nz;
    const GUIDE_EXTENT = 100_000;

    const drawGuides = useCallback(
      (g: Graphics) => {
        g.clear();
        if (!guides || guides.length === 0) return;
        for (const guide of guides) {
          if (guide.frame) {
            const { origin, rotation } = guide.frame;
            const vertical = guide.orientation === 'vertical';
            const from = localToStage(
              vertical
                ? { x: guide.position, y: -GUIDE_EXTENT }
                : { x: -GUIDE_EXTENT, y: guide.position },
              origin,
              rotation,
            );
            const to = localToStage(
              vertical
                ? { x: guide.position, y: GUIDE_EXTENT }
                : { x: GUIDE_EXTENT, y: guide.position },
              origin,
              rotation,
            );
            g.moveTo(from.x, from.y);
            g.lineTo(to.x, to.y);
          } else if (guide.orientation === 'vertical') {
            g.moveTo(guide.position, -GUIDE_EXTENT);
            g.lineTo(guide.position, canvasHeight + GUIDE_EXTENT);
          } else {
            g.moveTo(-GUIDE_EXTENT, guide.position);
            g.lineTo(canvasWidth + GUIDE_EXTENT, guide.position);
          }
        }
        g.stroke({ color: 0x7dd3fc, width: guideStrokeWidth });
      },
      [guides, canvasWidth, canvasHeight, guideStrokeWidth],
    );

    const hitArea = useMemo(
      () => new Rectangle(0, 0, size.width, size.height),
      [size.width, size.height],
    );

    // --- Canvas focus veil ----------------------------------------------------
    // A filter on the content layer only: the overlay layer above it (guides,
    // marquee, selection and crop controls) is never blurred.
    const veiledLayerRef = useRef<PixiContainer>(null);
    useFocusVeil({
      active: showFocusVeil,
      canvasRect: {
        left: viewportPan.x,
        top: viewportPan.y,
        right: viewportPan.x + canvasWidth * zoom,
        bottom: viewportPan.y + canvasHeight * zoom,
      },
      layerRef: veiledLayerRef,
      rendererReady,
      size,
    });

    return (
      <Application
        ref={appRef}
        width={size.width}
        height={size.height}
        resolution={devicePixelRatio}
        autoDensity
        antialias
        backgroundAlpha={0}
        onInit={() => {
          setRendererReady(true);
          onRendererReady?.();
        }}
        className="editor-stage editor-stage-fullscreen"
      >
        {/* Root event container — covers the full viewport for stage-level events. */}
        <pixiContainer
          label="event-root"
          eventMode="static"
          hitArea={hitArea}
          cursor="inherit"
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onWheel={handleWheel}
          onMouseLeave={handleMouseLeave}
        >
          {/* Graphic content: the canvas and its items. The canvas-focus veil
              filters this layer. */}
          <pixiContainer ref={veiledLayerRef} label="veiled-content">
            {/* Viewport transform group — pan + zoom. */}
            <pixiContainer x={viewportPan.x} y={viewportPan.y} scale={zoom}>
              <pixiGraphics label="canvas-backdrop" draw={drawBackdrop} eventMode="none" />
              <pixiGraphics draw={drawCanvasBorder} eventMode="none" />
              <pixiGraphics label="canvas-background" draw={drawCanvasBackground} eventMode="none" />
              {/* The checkerboard costs the same at every canvas size: see checkerboardTile. */}
              <pixiTilingSprite
                label="canvas-checkerboard"
                texture={getCheckerboardTile()}
                width={canvasWidth}
                height={canvasHeight}
                tileScale={CHECKERBOARD_TILE_SCALE_POINT}
                alpha={CHECKERBOARD_ALPHA}
                eventMode="none"
              />
              {/* Export container — background + items only (no overlays/guides). */}
              <pixiContainer ref={exportContainerRef} label="export-content">
                <pixiGraphics label="canvas-surface" draw={drawBackground} eventMode="none" />
                <PixiItemLayer
                  canvasWidth={canvasWidth}
                  canvasHeight={canvasHeight}
                  items={sceneItems}
                  onItemPointerDown={handleItemPointerDown}
                  onItemDoubleClick={handleItemDoubleClick}
                  onCanvasPress={handleItemCanvasPress}
                  readItemPressMode={readItemPressMode}
                  onItemHoverChange={onItemHoverChange}
                  startPanDrag={startPanDrag}
                  toCanvasPointer={toCanvasPointer}
                  zoom={zoom}
                  rasterZoom={rasterZoom}
                  devicePixelRatio={devicePixelRatio}
                  lastClickRef={lastClickRef}
                  pressSerialRef={pressSerialRef}
                />
              </pixiContainer>
              {/* The image being cropped is content too; its controls are not. */}
              {cropSession ? (
                <PixiImageCropContent
                  fullImageItem={cropSession.fullImageItem}
                  previewItem={cropSession.previewItem}
                  rasterZoom={rasterZoom}
                  devicePixelRatio={devicePixelRatio}
                />
              ) : null}
            </pixiContainer>
          </pixiContainer>
          {/* Editing UI, above the veil: same pan + zoom. */}
          <pixiContainer label="editor-overlays" x={viewportPan.x} y={viewportPan.y} scale={zoom}>
            {/* Marquee preview */}
            {marqueeRect ? (
              <pixiGraphics label="marquee-preview" draw={drawMarquee} eventMode="none" />
            ) : null}
            {/* Text-create preview outline */}
            {textCreateRect ? (
              <pixiGraphics label="text-create-preview" draw={drawTextCreate} eventMode="none" />
            ) : null}
            {/* Guide lines (below selection handles) */}
            {guides && guides.length > 0 ? (
              <pixiGraphics label="guide-lines" draw={drawGuides} eventMode="none" />
            ) : null}
            {/* Hover outline (below the selection and its handles) */}
            {hoverOutline ? <PixiHoverOutline outline={hoverOutline} zoom={zoom} /> : null}
            {/* Crop overlay (replaces selection overlay when active) */}
            {cropSession ? (
              <PixiImageCropOverlay
                beginCropFullResize={beginCropFullResize}
                beginCropFullRotate={beginCropFullRotate}
                beginCropPan={beginCropPan}
                beginCropResize={beginCropResize}
                commitCropSession={commitCropSession}
                fullImageItem={cropSession.fullImageItem}
                lastClickRef={lastClickRef}
                pressSerialRef={pressSerialRef}
                previewItem={cropSession.previewItem}
                toCanvasPointer={toCanvasPointer}
                zoom={zoom}
              />
            ) : (
              <PixiSelectionOverlay
                selectedRenderedItem={selectedRenderedItem}
                renderedSelectedItems={renderedSelectedItems}
                showGroupSelection={showGroupSelection}
                hideTransformHandles={hideTransformHandles}
                handlesInteractive={handlesInteractive}
                passHandlePress={passHandlePress}
                groupOverlayFrame={groupOverlayFrame}
                zoom={zoom}
                beginResize={beginResize}
                beginRotate={beginRotate}
                beginGroupResize={beginGroupResize}
                beginGroupRotate={beginGroupRotate}
                beginPolygonVertexHandle={beginPolygonVertexHandle}
                beginPolygonEdgeInsert={beginPolygonEdgeInsert}
                selectedPolygonVertexIndex={selectedPolygonVertexIndex}
                toCanvasPointer={toCanvasPointer}
              />
            )}
          </pixiContainer>
        </pixiContainer>
      </Application>
    );
  },
);
