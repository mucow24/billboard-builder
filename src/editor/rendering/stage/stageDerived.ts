import type { CanvasItem } from '../../document/documentTypes';
import { isLineItem } from '../../document/polygonVertices';
import { handlePointsForBox, RESIZE_HANDLE_NAMES, type ResizeHandle } from '../../geometry/handles';
import { normalizeRectFromPoints, rotateGroupPointerDelta } from '../interaction/interactionSession';
import { getGroupResizeFrame } from '../interaction/groupTransforms';
import { getSelectionFrameForRotation } from '../interaction/selectionGeometry';
import { getRenderBox } from '../../geometry/renderBox';
import {
  getCanvasOverlayMetrics,
  getGroupTransformBox,
  getResizeHandleViewportRects,
  getShapeOverlayHandlePoints,
  getViewportHandleRect,
  hasTransformBox,
} from './overlays/overlayGeometry';

interface RotationSession {
  bounds: { x: number; y: number; width: number; height: number };
  currentPointer: { x: number; y: number };
  frameRotation: number;
  pointerStart: { x: number; y: number };
  previewItems: CanvasItem[];
}

interface GroupResizeSession extends RotationSession {
  handle: ResizeHandle;
  lockRatio?: boolean;
}

interface StageViewportAdapter {
  toViewportPoint: (point: { x: number; y: number }) => { x: number; y: number };
  toViewportRect: (rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) => { left: number; top: number; width: number; height: number };
}

function getGroupOverlayFrame(params: {
  renderedGroupBounds: { x: number; y: number; width: number; height: number } | null;
  renderedSelectionFrame: {
    bounds: { x: number; y: number; width: number; height: number };
    rotation: number;
  } | null;
  session: {
    kind: string;
    bounds?: { x: number; y: number; width: number; height: number };
    currentPointer?: { x: number; y: number };
    frameRotation?: number;
    handle?: ResizeHandle;
    lockRatio?: boolean;
    pointerStart?: { x: number; y: number };
    previewItems?: CanvasItem[];
    shiftConstrain?: boolean;
  } | null;
}) {
  const baseGroupFrame =
    params.renderedSelectionFrame ??
    (params.renderedGroupBounds
      ? { bounds: params.renderedGroupBounds, rotation: 0 }
      : null);
  const rotationSession =
    params.session?.kind === 'group-rotate' ? (params.session as RotationSession) : null;
  const dragSession =
    params.session?.kind === 'group-drag' ? (params.session as RotationSession) : null;
  const resizeSession =
    params.session?.kind === 'group-resize'
      ? (params.session as GroupResizeSession)
      : null;

  if (rotationSession) {
    return getSelectionFrameForRotation(
      rotationSession.previewItems,
      rotationSession.frameRotation +
        rotateGroupPointerDelta(
          rotationSession.bounds,
          rotationSession.pointerStart,
          rotationSession.currentPointer,
          Boolean(params.session?.shiftConstrain),
        ),
    );
  }

  if (dragSession) {
    return getSelectionFrameForRotation(
      dragSession.previewItems,
      dragSession.frameRotation,
    );
  }

  if (resizeSession) {
    return getGroupResizeFrame(
      resizeSession.bounds,
      resizeSession.handle,
      resizeSession.currentPointer,
      resizeSession.frameRotation,
      resizeSession.lockRatio,
    );
  }

  return baseGroupFrame;
}

export function buildStageDerivedState(params: {
  activeTool?: string;
  canvasBounds: { x: number; y: number; width: number; height: number };
  renderedGroupBounds: { x: number; y: number; width: number; height: number } | null;
  renderedSelectedItems: CanvasItem[];
  renderedSelectionFrame: {
    bounds: { x: number; y: number; width: number; height: number };
    rotation: number;
  } | null;
  selectedRenderedItem: CanvasItem | null;
  /**
   * Draw the selection without transform handles: it contains a locked item
   * or group, or a marquee is still selecting it.
   */
  hideTransformHandles?: boolean;
  cropSession?: {
    previewItem: CanvasItem;
    fullImageItem: CanvasItem;
  } | null;
  session: {
    kind: string;
    currentPointer?: { x: number; y: number };
    frameRotation?: number;
    handle?: ResizeHandle;
    lockRatio?: boolean;
    pointerStart?: { x: number; y: number };
    previewItem?: CanvasItem;
    previewItems?: CanvasItem[];
    tool?: string;
    bounds?: { x: number; y: number; width: number; height: number };
  } | null;
  zoom: number;
  viewport: StageViewportAdapter;
}) {
  const cropSession = params.cropSession ?? null;
  const overlayMetrics = getCanvasOverlayMetrics(params.zoom);
  const groupOverlayFrame = getGroupOverlayFrame({
    renderedGroupBounds: params.renderedGroupBounds,
    renderedSelectionFrame: params.renderedSelectionFrame,
    session: params.session,
  });
  const hideTransformHandles = params.hideTransformHandles ?? false;
  const selectedShapeHandleRects =
    !cropSession &&
    !hideTransformHandles &&
    params.renderedSelectedItems.length <= 1 &&
    params.selectedRenderedItem &&
    // Polygons and bent lines get the resize box in addition to their vertex
    // handles; only a straight line (endpoint handles) opts out of it.
    hasTransformBox(params.selectedRenderedItem)
      ? getResizeHandleViewportRects(
          getShapeOverlayHandlePoints(params.selectedRenderedItem, params.zoom),
          params.viewport.toViewportPoint,
        )
      : null;
  // A line is an open polygon; its two ends are its first and last vertex.
  const selectedLine =
    params.selectedRenderedItem && isLineItem(params.selectedRenderedItem)
      ? params.selectedRenderedItem
      : null;
  const selectedLineHandleRects =
    !cropSession &&
    !hideTransformHandles &&
    params.renderedSelectedItems.length <= 1 &&
    selectedLine
      ? {
          start: getViewportHandleRect(
            params.viewport.toViewportPoint(selectedLine.vertices[0]),
          ),
          end: getViewportHandleRect(
            params.viewport.toViewportPoint(
              selectedLine.vertices[selectedLine.vertices.length - 1],
            ),
          ),
        }
      : null;
  const marqueeViewportRect =
    params.session?.kind === 'marquee' &&
    params.session.pointerStart &&
    params.session.currentPointer
      ? (() => {
          const rect = normalizeRectFromPoints(
            params.session.pointerStart,
            params.session.currentPointer,
          );
          return params.viewport.toViewportRect(rect);
        })()
      : null;
  const groupOverlayViewportRect = groupOverlayFrame
    ? params.viewport.toViewportRect(groupOverlayFrame.bounds)
    : null;
  const selectedItemViewportRect =
    params.renderedSelectedItems.length <= 1 && params.selectedRenderedItem
      ? params.viewport.toViewportRect(getRenderBox(params.selectedRenderedItem))
      : null;
  const groupHandlePoints = groupOverlayFrame && !hideTransformHandles
    ? handlePointsForBox(getGroupTransformBox(groupOverlayFrame), overlayMetrics.rotateHandleOffset)
    : null;
  const groupHandleViewportPoints = groupHandlePoints
    ? Object.fromEntries(
        RESIZE_HANDLE_NAMES.map((handle) => [
          handle,
          params.viewport.toViewportPoint(groupHandlePoints[handle]),
        ] as const),
      )
    : null;
  const groupRotaterViewportPoint = groupHandlePoints
    ? params.viewport.toViewportPoint(groupHandlePoints.rotater)
    : null;
  const cropHandleViewportPoints = cropSession
    ? Object.fromEntries(
        RESIZE_HANDLE_NAMES.map((handle) => [
          handle,
          params.viewport.toViewportPoint(
            getShapeOverlayHandlePoints(
              cropSession.previewItem as CanvasItem,
              params.zoom,
            )[handle],
          ),
        ]),
      )
    : null;
  const cropFullImageHandleViewportPoints = cropSession
    ? Object.fromEntries(
        RESIZE_HANDLE_NAMES.map((handle) => [
          handle,
          params.viewport.toViewportPoint(
            getShapeOverlayHandlePoints(
              cropSession.fullImageItem as CanvasItem,
              params.zoom,
            )[handle],
          ),
        ]),
      )
    : null;
  const cropFullImageRotaterViewportPoint = cropSession
    ? params.viewport.toViewportPoint(
        getShapeOverlayHandlePoints(
          cropSession.fullImageItem as CanvasItem,
          params.zoom,
        ).rotater,
      )
    : null;

  return {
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
    showGroupInteractionHooks: params.renderedSelectedItems.length > 1 && params.activeTool === 'select',
  };
}
