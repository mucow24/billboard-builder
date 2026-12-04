import type { CanvasItem } from '../../document/documentTypes';
import { handlePointsForBox, RESIZE_HANDLE_NAMES, type ResizeHandle } from '../../geometry/handles';
import { rotateGroupPointerDelta } from '../interaction/interactionSession';
import { getGroupResizeFrame } from '../interaction/groupTransforms';
import { constrain, type Modifiers } from '../interaction/modifiers';
import { getSelectionFrameForRotation } from '../interaction/selectionGeometry';
import {
  getCanvasOverlayMetrics,
  getGroupTransformBox,
  getShapeOverlayHandlePoints,
} from './overlays/overlayGeometry';

interface RotationSession {
  bounds: { x: number; y: number; width: number; height: number };
  currentPointer: { x: number; y: number };
  frameRotation: number;
  pointerStart: { x: number; y: number };
  previewItems: CanvasItem[];
  modifiers: Modifiers;
}

interface GroupResizeSession extends RotationSession {
  handle: ResizeHandle;
  lockRatio?: boolean;
}

interface StageViewportAdapter {
  toViewportPoint: (point: { x: number; y: number }) => { x: number; y: number };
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
    modifiers?: Modifiers;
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
          constrain(rotationSession.modifiers),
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
    groupRotaterViewportPoint,
    showGroupSelection: params.renderedSelectedItems.length > 1 && params.activeTool === 'select',
  };
}
