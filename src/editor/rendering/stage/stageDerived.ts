import type { CanvasItem } from '../../document/documentTypes';
import { handlePointsForBox, RESIZE_HANDLE_NAMES } from '../../geometry/handles';
import type { InteractionSession } from '../interaction/interactionSession';
import { getGroupResizeFrame, groupRotationDelta } from '../interaction/groupTransforms';
import { constrain } from '../interaction/modifiers';
import { getSelectionFrameForRotation } from '../interaction/selectionGeometry';
import type { CropMode } from '../interaction/cropDrag';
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
          groupRotationDelta(
            session.bounds,
            session.pointerStart,
            session.currentPointer,
            constrain(session.modifiers) ? session.frameRotation : null,
          ),
        null,
      );
    case 'group-drag':
      return getSelectionFrameForRotation(session.previewItems, session.frameRotation, null);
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

/** What the stage's derived state reads of the gesture machine's view (stageView.ts's StageView). */
export interface DerivedStageView {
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
  cropMode: CropMode | null;
  session: InteractionSession | null;
}

export function buildStageDerivedState(params: {
  activeTool?: string;
  canvasBounds: { x: number; y: number; width: number; height: number };
  view: DerivedStageView;
  zoom: number;
  viewport: StageViewportAdapter;
}) {
  const { view } = params;
  const { cropMode } = view;
  const overlayMetrics = getCanvasOverlayMetrics(params.zoom);
  const groupOverlayFrame = getGroupOverlayFrame({
    renderedGroupBounds: view.renderedGroupBounds,
    renderedSelectionFrame: view.renderedSelectionFrame,
    session: view.session,
  });
  const hideTransformHandles = view.hideTransformHandles ?? false;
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
  const cropHandleViewportPoints = cropMode
    ? Object.fromEntries(
        RESIZE_HANDLE_NAMES.map((handle) => [
          handle,
          params.viewport.toViewportPoint(
            getShapeOverlayHandlePoints(
              cropMode.previewItem,
              params.zoom,
            )[handle],
          ),
        ]),
      )
    : null;
  const cropFullImageHandleViewportPoints = cropMode
    ? Object.fromEntries(
        RESIZE_HANDLE_NAMES.map((handle) => [
          handle,
          params.viewport.toViewportPoint(
            getShapeOverlayHandlePoints(
              cropMode.fullImageItem,
              params.zoom,
            )[handle],
          ),
        ]),
      )
    : null;
  const cropFullImageRotaterViewportPoint = cropMode
    ? params.viewport.toViewportPoint(
        getShapeOverlayHandlePoints(
          cropMode.fullImageItem,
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
    showGroupSelection: view.renderedSelectedItems.length > 1 && params.activeTool === 'select',
  };
}
