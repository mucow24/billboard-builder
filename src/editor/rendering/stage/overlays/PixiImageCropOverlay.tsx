import { useCallback, useMemo } from 'react';
import { Graphics, Rectangle } from 'pixi.js';
import type { FederatedPointerEvent } from 'pixi.js';

import type { ImageCanvasItem } from '../../../document/documentTypes';
import { getSelectionOutlinePoints } from '../../interaction/solvers';
import {
  RESIZE_HANDLE_NAMES,
  type ResizeHandle,
} from '../../../geometry/handles';
import { getRenderBox } from '../../../geometry/renderBox';

import type { PressTarget, ScenePress } from '../../interaction/gestureTypes';
import {
  getCanvasOverlayMetrics,
  getShapeOverlayHandlePoints,
} from './overlayGeometry';
import { PixiImageContent } from '../items/PixiImageContent';

// ── Colours ────────────────────────────────────────────────────────────────
const FULL_IMAGE_STROKE = 0x3b82f6;
const FULL_HANDLE_FILL = 0xffffff;
const CROP_OUTLINE_OVERLAY = 0x111111;
const CROP_OUTLINE_UNDERLAY = 0xffffff;

// ── Types ──────────────────────────────────────────────────────────────────

interface PixiImageCropOverlayProps {
  fullImageItem: ImageCanvasItem;
  /**
   * Every press on the frame's handles, the picture's handles and the
   * picture, with any button: the gesture machine decides what it is for (a
   * double-click on the picture commits crop mode).
   */
  onPress: ScenePress;
  previewItem: ImageCanvasItem;
  zoom: number;
}

/** A press handler that reports a press on `target`, kept from the stage. */
const pressOn = (onPress: ScenePress, target: PressTarget) => (e: FederatedPointerEvent) => {
  e.stopPropagation();
  onPress(target, e.nativeEvent as MouseEvent, { x: e.global.x, y: e.global.y });
};

// ── Crop handle visual points (L-shapes at corners, bars at edges) ─────────

function getCropHandleVisualPoints(
  item: ImageCanvasItem,
  handle: ResizeHandle,
  zoom: number,
): number[] {
  const m = getCanvasOverlayMetrics(zoom);
  const { width, height } = item;
  switch (handle) {
    case 'top-left':
      return [0, m.cropCornerLength, 0, 0, m.cropCornerLength, 0];
    case 'top-center':
      return [width / 2 - m.cropSideHandleLength / 2, 0, width / 2 + m.cropSideHandleLength / 2, 0];
    case 'top-right':
      return [width - m.cropCornerLength, 0, width, 0, width, m.cropCornerLength];
    case 'middle-left':
      return [0, height / 2 - m.cropSideHandleLength / 2, 0, height / 2 + m.cropSideHandleLength / 2];
    case 'middle-right':
      return [width, height / 2 - m.cropSideHandleLength / 2, width, height / 2 + m.cropSideHandleLength / 2];
    case 'bottom-left':
      return [0, height - m.cropCornerLength, 0, height, m.cropCornerLength, height];
    case 'bottom-center':
      return [width / 2 - m.cropSideHandleLength / 2, height, width / 2 + m.cropSideHandleLength / 2, height];
    case 'bottom-right':
      return [width - m.cropCornerLength, height, width, height, width, height - m.cropCornerLength];
  }
}

// ── Helpers to draw polylines via Graphics ─────────────────────────────────

function drawPolyline(g: Graphics, pts: number[], stroke: number, width: number) {
  if (pts.length < 4) return;
  g.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) {
    g.lineTo(pts[i], pts[i + 1]);
  }
  g.stroke({ color: stroke, width });
}

// ── Image content ──────────────────────────────────────────────────────────

interface PixiImageCropContentProps {
  fullImageItem: ImageCanvasItem;
  previewItem: ImageCanvasItem;
  /**
   * The opacity the image is seen at: its own times that of every group
   * around it (`RenderableCanvasItem.visibleOpacity`). It is drawn alone, out
   * of any group's fade.
   */
  opacity: number;
  /** What the image is rasterised for, as for the items (see PixiItemLayer). */
  rasterZoom: number;
  devicePixelRatio: number;
}

/**
 * The image being cropped: the whole image, dimmed, with the kept area over
 * it. It is graphic content, drawn with the items (under the canvas-focus
 * veil); `PixiImageCropOverlay` draws the crop controls above it.
 */
export function PixiImageCropContent({
  fullImageItem,
  previewItem,
  opacity,
  rasterZoom,
  devicePixelRatio,
}: PixiImageCropContentProps) {
  const fullRenderBox = getRenderBox(fullImageItem);
  const previewRenderBox = getRenderBox(previewItem);
  const fullRotationRad = (fullImageItem.rotation * Math.PI) / 180;
  const previewRotationRad = (previewItem.rotation * Math.PI) / 180;

  return (
    <>
      {/* Dimmed full image (background) */}
      <pixiContainer
        x={fullRenderBox.x}
        y={fullRenderBox.y}
        rotation={fullRotationRad}
        alpha={Math.min(1, opacity * 0.35)}
        eventMode="none"
      >
        <PixiImageContent item={fullImageItem} zoom={rasterZoom} devicePixelRatio={devicePixelRatio} />
      </pixiContainer>

      {/* Preview image (active crop area) */}
      <pixiContainer
        x={previewRenderBox.x}
        y={previewRenderBox.y}
        rotation={previewRotationRad}
        alpha={opacity}
        eventMode="none"
      >
        <PixiImageContent item={previewItem} zoom={rasterZoom} devicePixelRatio={devicePixelRatio} />
      </pixiContainer>
    </>
  );
}

// ── Component ──────────────────────────────────────────────────────────────

export function PixiImageCropOverlay({
  fullImageItem,
  onPress,
  previewItem,
  zoom,
}: PixiImageCropOverlayProps) {
  // The same objects while the image and the zoom are the same: the outlines
  // and handles below are drawn again only when one of them is another, not
  // every time the editor is rendered. Each such drawing is a frame of the
  // stage (`drawOnChange`).
  const m = useMemo(() => getCanvasOverlayMetrics(zoom), [zoom]);
  const fullOutlinePoints = useMemo(() => getSelectionOutlinePoints(fullImageItem), [fullImageItem]);
  const fullHandlePoints = useMemo(() => getShapeOverlayHandlePoints(fullImageItem, zoom), [fullImageItem, zoom]);
  const cropHandlePoints = getShapeOverlayHandlePoints(previewItem, zoom);
  const fullRenderBox = getRenderBox(fullImageItem);
  const fullRotationRad = (fullImageItem.rotation * Math.PI) / 180;
  const previewRotationRad = (previewItem.rotation * Math.PI) / 180;

  // ── Pan area over full image (transparent, interactive) ────────────────
  const drawPanArea = useCallback(
    (g: Graphics) => {
      g.clear();
      g.rect(0, 0, fullRenderBox.width, fullRenderBox.height);
      g.fill({ color: 0x000000, alpha: 0.001 });
    },
    [fullRenderBox.width, fullRenderBox.height],
  );

  const handlePanMouseDown = useMemo(() => pressOn(onPress, { kind: 'crop-image' }), [onPress]);

  // ── Full image outline (blue closed polyline) ─────────────────────────
  const drawFullOutline = useCallback(
    (g: Graphics) => {
      g.clear();
      // Close the outline by appending the first point
      const closed = fullOutlinePoints.length >= 4
        ? [...fullOutlinePoints, fullOutlinePoints[0], fullOutlinePoints[1]]
        : fullOutlinePoints;
      drawPolyline(g, closed, FULL_IMAGE_STROKE, m.selectionStrokeWidth);
    },
    [fullOutlinePoints, m.selectionStrokeWidth],
  );

  // ── Full image resize handles (blue circles) ──────────────────────────
  const drawFullHandles = useCallback(
    (g: Graphics) => {
      g.clear();
      for (const handle of RESIZE_HANDLE_NAMES) {
        const pt = fullHandlePoints[handle];
        g.circle(pt.x, pt.y, m.fullHandleRadius);
        g.fill(FULL_HANDLE_FILL);
        g.stroke({ color: FULL_IMAGE_STROKE, width: m.handleStrokeWidth });
      }
      // Rotate handle
      const rot = fullHandlePoints.rotater;
      g.circle(rot.x, rot.y, m.fullHandleRadius);
      g.fill(FULL_HANDLE_FILL);
      g.stroke({ color: FULL_IMAGE_STROKE, width: m.handleStrokeWidth });
    },
    [fullHandlePoints, m.fullHandleRadius, m.handleStrokeWidth],
  );

  // ── Hit areas for full image handles (invisible, interactive) ─────────
  const fullHandleHitSize = m.cropHandleHitSize;

  const fullHandleMouseDownMap = useMemo(
    () => Object.fromEntries(
      RESIZE_HANDLE_NAMES.map((handle) => [handle, pressOn(onPress, { kind: 'crop-image-handle', handle })]),
    ) as Record<ResizeHandle, (e: FederatedPointerEvent) => void>,
    [onPress],
  );

  const fullHandleHitArea = useMemo(
    () => new Rectangle(
      -fullHandleHitSize / 2, -fullHandleHitSize / 2,
      fullHandleHitSize, fullHandleHitSize,
    ),
    [fullHandleHitSize],
  );

  const cropHandleHitArea = useMemo(
    () => new Rectangle(
      -m.cropHandleHitSize / 2, -m.cropHandleHitSize / 2,
      m.cropHandleHitSize, m.cropHandleHitSize,
    ),
    [m.cropHandleHitSize],
  );

  const panHitArea = useMemo(
    () => new Rectangle(0, 0, fullRenderBox.width, fullRenderBox.height),
    [fullRenderBox.width, fullRenderBox.height],
  );

  const handleRotateMouseDown = useMemo(
    () => pressOn(onPress, { kind: 'crop-image-handle', handle: 'rotater' }),
    [onPress],
  );

  // ── Crop outline (white underlay + black overlay) ─────────────────────
  const previewRenderBox = getRenderBox(previewItem);

  const drawCropOutline = useCallback(
    (g: Graphics) => {
      g.clear();
      const w = previewRenderBox.width;
      const h = previewRenderBox.height;
      const outlinePts = [0, 0, w, 0, w, h, 0, h, 0, 0];

      // White underlay
      drawPolyline(g, outlinePts, CROP_OUTLINE_UNDERLAY, m.cropOutlineUnderlayWidth);
      // Black overlay
      drawPolyline(g, outlinePts, CROP_OUTLINE_OVERLAY, m.cropOutlineStrokeWidth);

      // Handle visuals (underlay + overlay for each handle)
      for (const handle of RESIZE_HANDLE_NAMES) {
        const pts = getCropHandleVisualPoints(previewItem, handle, zoom);
        drawPolyline(g, pts, CROP_OUTLINE_UNDERLAY, m.cropHandleUnderlayWidth);
      }
      for (const handle of RESIZE_HANDLE_NAMES) {
        const pts = getCropHandleVisualPoints(previewItem, handle, zoom);
        drawPolyline(g, pts, CROP_OUTLINE_OVERLAY, m.cropHandleStrokeWidth);
      }
    },
    [previewItem, previewRenderBox.width, previewRenderBox.height, zoom, m],
  );

  // ── Hit areas for crop handles (invisible, interactive) ───────────────
  const cropHandleMouseDownMap = useMemo(
    () => Object.fromEntries(
      RESIZE_HANDLE_NAMES.map((handle) => [handle, pressOn(onPress, { kind: 'crop-frame-handle', handle })]),
    ) as Record<ResizeHandle, (e: FederatedPointerEvent) => void>,
    [onPress],
  );

  return (
    <>
      {/* Pan area over full image */}
      <pixiContainer
        label="crop-pan-area"
        x={fullRenderBox.x}
        y={fullRenderBox.y}
        rotation={fullRotationRad}
        eventMode="static"
        hitArea={panHitArea}
        onMouseDown={handlePanMouseDown}
      >
        <pixiGraphics draw={drawPanArea} eventMode="none" />
      </pixiContainer>

      {/* Full image outline (solid blue) */}
      <pixiGraphics draw={drawFullOutline} eventMode="none" />

      {/* Full image handles (visual) */}
      <pixiGraphics draw={drawFullHandles} eventMode="none" />

      {/* Full image handle hit areas */}
      {RESIZE_HANDLE_NAMES.map((handle) => {
        const pt = fullHandlePoints[handle];
        return (
          <pixiContainer
            key={`crop-full-hit-${handle}`}
            label={`crop-full-handle:${handle}`}
            x={pt.x}
            y={pt.y}
            eventMode="static"
            hitArea={fullHandleHitArea}
            onMouseDown={fullHandleMouseDownMap[handle]}
          />
        );
      })}

      {/* Rotate handle hit area */}
      <pixiContainer
        label="crop-full-handle:rotater"
        x={fullHandlePoints.rotater.x}
        y={fullHandlePoints.rotater.y}
        eventMode="static"
        hitArea={fullHandleHitArea}
        onMouseDown={handleRotateMouseDown}
      />

      {/* Crop outline + handle visuals (non-interactive, in preview space) */}
      <pixiContainer
        x={previewRenderBox.x}
        y={previewRenderBox.y}
        rotation={previewRotationRad}
        eventMode="none"
      >
        <pixiGraphics draw={drawCropOutline} eventMode="none" />
      </pixiContainer>

      {/* Crop handle hit areas (in stage space) */}
      {RESIZE_HANDLE_NAMES.map((handle) => {
        const pt = cropHandlePoints[handle];
        return (
          <pixiContainer
            key={`crop-handle-hit-${handle}`}
            label={`crop-handle:${handle}`}
            x={pt.x}
            y={pt.y}
            eventMode="static"
            hitArea={cropHandleHitArea}
            onMouseDown={cropHandleMouseDownMap[handle]}
          />
        );
      })}
    </>
  );
}
