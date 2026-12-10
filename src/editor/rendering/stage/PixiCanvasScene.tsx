import { Suspense, forwardRef, lazy, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from 'react';
import { Application, extend, type ApplicationRef } from '@pixi/react';
import { Container, Graphics, Rectangle, Sprite, Text, TextureSource, TilingSprite } from 'pixi.js';
import type { FederatedPointerEvent, FederatedWheelEvent, Container as PixiContainer } from 'pixi.js';

import type {
  CanvasTool,
  ProjectDocument,
} from '../../document/documentTypes';
import { localToStage, type Point } from '../../geometry/transform2d';
import type { ScenePress } from '../interaction/gestureTypes';
import type { StageHandle } from '../interaction/stageTypes';
import type { StageView } from '../interaction/stageView';
import { createStageHandle } from './stageHandle';
import { useNoteDrawnDocument } from './drawnDocument';
import { drawOnChange } from './drawOnChange';

import { PixiImageCropContent, PixiImageCropOverlay } from './overlays/PixiImageCropOverlay';
import { PixiItemLayer } from './items/PixiItemLayer';
import { CHECKERBOARD_ALPHA, CHECKERBOARD_TILE_SCALE, getCheckerboardTile } from './checkerboardTile';
import { useWheelKeptFromPage } from './viewport/keepWheelFromPage';
import { useTextTexturesFreedAfterRedraw } from './textTexturesAfterRedraw';
import { useContextRestores } from './contextRestores';
import { useBubblePhaseHandler } from './useBubblePhaseHandler';
import { isCanvasSurface } from './canvasSurface';
import { PixiHoverOutline, PixiSelectionOverlay } from './overlays/PixiSelectionOverlay';
import type { HoverOutline } from './overlays/hoverOutline';
import { BACKDROP_SIZE, CANVAS_SURFACE_FILL } from './renderConstants';
import { useDevicePixelRatio } from './viewport/useDevicePixelRatio';
import { useFocusVeil } from './filters/useFocusVeil';
import { markRendererStarted } from '../rendererStarted';

// The proof kit's capture and the renderer stats: only in a build that holds
// the test harness (see `__BB_TEST_HARNESS__` in vite.config.ts).
const SceneProbes = __BB_TEST_HARNESS__ ? lazy(() => import('./testHarness/SceneProbes')) : null;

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
  selectedPolygonVertexIndex: number | null;
  /** The gesture machine's view: the items as drawn, the session, crop mode and the guides. */
  view: StageView;
  document: ProjectDocument;
  groupOverlayFrame: {
    bounds: { x: number; y: number; width: number; height: number };
    rotation: number;
  } | null;
  /** Outline of what a click at the pointer would select, or null for none. */
  hoverOutline: HoverOutline | null;
  onItemHoverChange: (itemId: string, hovering: boolean, pointerTarget?: EventTarget | null) => void;
  /** Every pointer move over the stage: its viewport point when it reached no item or control, else null. */
  onBareCanvasMove: (viewportPoint: Point | null, pointerTarget: EventTarget | null) => void;
  /**
   * Every press on the scene: on an item, a handle, crop mode's controls or
   * the canvas. The gesture machine decides what it is for, as the editor is
   * now, not as the scene last rendered it (see useLatestCallbacks).
   */
  onPress: ScenePress;
  onStageMouseLeave: () => void;
  /** A wheel over the stage: the browser's event and Pixi's viewport point. */
  onStageWheel: (nativeEvent: WheelEvent, viewportPoint: Point) => void;
  /** Blur and darken the items outside the canvas (canvas focus). */
  showFocusVeil?: boolean;
  showGroupSelection: boolean;
  size: { width: number; height: number };
  spacebarHeld: boolean;
  viewportPan: { x: number; y: number };
  zoom: number;
  /** The zoom that text, SVG images and generators are rasterised for (see `useSettledZoom`). */
  rasterZoom: number;
  /** Offer the proof kit's capture on `window.__BB_TEST__` (see `SceneProbes`): the test harness only. */
  exposeExportCapture?: boolean;
}

export const PixiCanvasScene = forwardRef<StageHandle, PixiCanvasSceneProps>(
  function PixiCanvasScene(
    {
      activeTool,
      onRendererReady,
      selectedPolygonVertexIndex,
      view,
      document: doc,
      groupOverlayFrame,
      hoverOutline,
      onItemHoverChange,
      onBareCanvasMove,
      onPress,
      onStageMouseLeave,
      onStageWheel,
      showFocusVeil = false,
      showGroupSelection,
      size,
      spacebarHeld,
      viewportPan,
      zoom,
      rasterZoom,
      exposeExportCapture = false,
    },
    ref,
  ) {
    const { cropMode, guides, renderedItems, renderedSelectedItems, selectedRenderedItem, hideTransformHandles, session } = view;
    const appRef = useRef<ApplicationRef>(null);
    const exportContainerRef = useRef<PixiContainer>(null);
    const [rendererReady, setRendererReady] = useState(false);

    useImperativeHandle(ref, () => createStageHandle(appRef, exportContainerRef), []);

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

    useWheelKeptFromPage(appRef, rendererReady);
    // B92: the items are made again when the WebGL context comes back, so text is drawn anew.
    const contextRestores = useContextRestores(appRef, rendererReady);

    // --- Federated event wrappers (see `useBubblePhaseHandler`) -------------
    // A press that reaches the root landed on no item, handle or crop
    // control (each of those keeps its press from the stage): a press on the
    // canvas, on its surface or on nothing the stage names.
    const pressCanvas = useCallback(
      (event: FederatedPointerEvent) =>
        onPress({ kind: 'canvas', surface: isCanvasSurface(event) }, event.nativeEvent as MouseEvent, { x: event.global.x, y: event.global.y }),
      [onPress],
    );
    const handleMouseDown = useBubblePhaseHandler(pressCanvas);
    // Moves and releases reach the gesture machine from the window (the
    // interaction hook's one event source), not from the scene.
    const wheel = useCallback(
      (event: FederatedWheelEvent) =>
        onStageWheel(event.nativeEvent as WheelEvent, { x: event.global.x, y: event.global.y }),
      [onStageWheel],
    );
    const handleWheel = useBubblePhaseHandler(wheel);
    // A move whose target is the root reached no item or control: where a
    // generator showed too little to take it, the generator may still be
    // what a press there selects (useBareGeneratorHover).
    const handleMouseMove = useCallback(
      (event: FederatedPointerEvent) =>
        onBareCanvasMove(
          event.target === event.currentTarget ? { x: event.global.x, y: event.global.y } : null,
          event.nativeEvent?.target ?? null,
        ),
      [onBareCanvasMove],
    );
    const handleMouseLeave = useCallback(
      () => onStageMouseLeave(),
      [onStageMouseLeave],
    );

    // Whether the handles show their own cursors: not while the Hand or Zoom
    // tool is active, or Space is held with no gesture under way. This
    // render's answer would lag behind a tool change or a press of Space, so
    // it only picks the cursor: what a press on a handle is for, the gesture
    // machine decides when it comes.
    const handlesInteractive =
      activeTool !== 'pan' && activeTool !== 'zoom' && !(spacebarHeld && !session);

    // --- Filter cropped item out of normal rendering -----------------------
    const sceneItems = cropMode
      ? renderedItems.filter((item) => item.id !== cropMode.itemId)
      : renderedItems;
    const croppedRenderable = cropMode ? renderedItems.find((item) => item.id === cropMode.itemId) : undefined;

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

    const stage = (
      <Application
        ref={appRef}
        width={size.width}
        height={size.height}
        resolution={devicePixelRatio}
        autoDensity
        antialias
        backgroundAlpha={0}
        onInit={(app) => {
          drawOnChange(app);
          markRendererStarted();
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
                  key={contextRestores}
                  canvasWidth={canvasWidth}
                  canvasHeight={canvasHeight}
                  items={sceneItems}
                  onPress={onPress}
                  onItemHoverChange={onItemHoverChange}
                  zoom={zoom}
                  rasterZoom={rasterZoom}
                  devicePixelRatio={devicePixelRatio}
                />
              </pixiContainer>
              {/* The image being cropped is content too; its controls are not. */}
              {cropMode ? (
                <PixiImageCropContent
                  key={contextRestores}
                  fullImageItem={cropMode.fullImageItem}
                  previewItem={cropMode.previewItem}
                  opacity={croppedRenderable?.visibleOpacity ?? cropMode.previewItem.opacity}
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
            {cropMode ? (
              <PixiImageCropOverlay
                fullImageItem={cropMode.fullImageItem}
                onPress={onPress}
                previewItem={cropMode.previewItem}
                zoom={zoom}
              />
            ) : (
              <PixiSelectionOverlay
                selectedRenderedItem={selectedRenderedItem}
                renderedSelectedItems={renderedSelectedItems}
                showGroupSelection={showGroupSelection}
                hideTransformHandles={hideTransformHandles}
                handlesInteractive={handlesInteractive}
                groupOverlayFrame={groupOverlayFrame}
                zoom={zoom}
                onPress={onPress}
                selectedPolygonVertexIndex={selectedPolygonVertexIndex}
              />
            )}
          </pixiContainer>
        </pixiContainer>
        {/* Last, so that the rest of the scene's effects have run before its own. */}
        <TextTexturesFreed appRef={appRef} rendererReady={rendererReady} resolutionKey={`${rasterZoom}@${devicePixelRatio}`} />
        <DocumentDrawnNote document={doc} />
      </Application>
    );
    if (!SceneProbes || !exposeExportCapture) return stage;
    return (
      <>
        <Suspense fallback={null}>
          <SceneProbes appRef={appRef} exportContainerRef={exportContainerRef} rendererReady={rendererReady} />
        </Suspense>
        {stage}
      </>
    );
  },
);

/**
 * B91: frees what text gave back to Pixi's pools when it was drawn for the
 * zoom or pixel ratio before. Inside the scene's own renderer, after the
 * items, so that it looks in the commit that drew them (B105).
 */
function TextTexturesFreed(props: { appRef: RefObject<ApplicationRef | null>; rendererReady: boolean; resolutionKey: string }) {
  useTextTexturesFreedAfterRedraw(props.appRef, props.rendererReady, props.resolutionKey);
  return null;
}

/**
 * Notes, from inside the scene's own renderer, that the scene has drawn
 * `document`, with the font registry's version and the version of the
 * contours read that it drew with (B47): an export waits for it (B45). The
 * note follows both versions itself (`useNoteDrawnDocument`). The export
 * needs two things: the scene holding the document, and the loads that
 * document starts (image loads, faked-bold outline reads) under way, so that
 * its next waits (`imagesSettled`, `fontOutlinesSettled`) see them. Those
 * loads start in the items' passive effects (`useLoadedImage`'s subscription,
 * `requestFontOutlines`), and after a commit at default priority React may
 * run passive effects in a later task than layout effects. So the note is a
 * passive effect too, and this is the scene's last child, so its effect runs
 * after the items' effects. This rests on reading the code (React's and
 * `@pixi/react`'s): no test here tells a passive note from a layout one.
 */
function DocumentDrawnNote({ document }: { document: ProjectDocument }) {
  useNoteDrawnDocument(document);
  return null;
}
