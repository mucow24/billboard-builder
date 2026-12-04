import type { CanvasItem } from '../../document/documentTypes';
import { handlePointsForBox, RESIZE_HANDLE_NAMES } from '../../geometry/handles';
import { rotateGroupPointerDelta, type InteractionSession } from '../interaction/interactionSession';
import { getGroupResizeFrame } from '../interaction/groupTransforms';
import { constrain } from '../interaction/modifiers';
import { getSelectionFrameForRotation } from '../interaction/selectionGeometry';
import type { ImageCropSessionState } from '../interaction/useCropSession';
import {
  getCanvasOverlayMetrics,
  getGroupTransformBox,
  getShapeOverlayHandlePoints,
} from './overlays/overlayGeometry';

interface StageViewportAdapter {
  toViewportPoint: (point: { x: number; y: number }) => { x: number; y: number };
}

function getGroupOverlayFrame(params: {
  renderedGroupBounds: { x: number; y: number; width: number; height: number } | null;
  renderedSelectionFrame: {
    bounds: { x: number; y: number; width: number; height: number };
    rotation: number;
  } | null;
  session: InteractionSession | null;
}) {
  const { session } = params;
  switch (session?.kind) {
    case 'group-rotate':
      return getSelectionFrameForRotation(
        session.previewItems,
        session.frameRotation +
          rotateGroupPointerDelta(
            session.bounds,
            session.pointerStart,
            session.currentPointer,
            constrain(session.modifiers),
          ),
      );
    case 'group-drag':
      return getSelectionFrameForRotation(session.previewItems, session.frameRotation);
    case 'group-resize':
      return getGroupResizeFrame(
        session.bounds,
        session.handle,
        session.currentPointer,
        session.frameRotation,
        session.lockRatio,
      );
  }
  return (
    params.renderedSelectionFrame ??
    (params.renderedGroupBounds ? { bounds: params.renderedGroupBounds, rotation: 0 } : null)
  );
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
  cropSession: ImageCropSessionState | null;
  session: InteractionSession | null;
  zoom: number;
  viewport: StageViewportAdapter;
}) {
  const { cropSession } = params;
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
              cropSession.previewItem,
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
              cropSession.fullImageItem,
              params.zoom,
            )[handle],
          ),
        ]),
      )
    : null;
  const cropFullImageRotaterViewportPoint = cropSession
    ? params.viewport.toViewportPoint(
        getShapeOverlayHandlePoints(
          cropSession.fullImageItem,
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
