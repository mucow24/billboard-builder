import { getCreatePreview } from './createdItem';
import {
  getUniformScale,
  solveDragSession,
  solvePolygonVertexSession,
  solveResizeSession,
  solveRotateSession,
} from './solvers';
import { rotatePoint, type Point } from '../../geometry/transform2d';
import {
  buildGroupDragPreviews,
  buildGroupResizePreviews,
  buildGroupRotatePreviews,
  getGroupResizeFrame,
} from './groupTransforms';
import { getSelectionRenderBounds } from './selectionGeometry';
import {
  getResizeSnappedRect,
  getSnappedRect,
  SNAP_THRESHOLD,
  type Snap,
  type SnapCandidates,
} from '../../geometry/snapping';
import { constrain, scaleContents, snapOff, type Modifiers } from './modifiers';
import { reachesAxisLock } from './slop';
import { chooseVertexEdgeLock } from './vertexSnapping';
import type { PolygonCanvasItem } from '../../document/documentTypes';
import {
  type InteractionSession,
  type ShapeItem,
  isScalingResize,
  withinClickSlop,
} from './interactionSession';
import {
  constrainSnappedRectToRatio,
  constrainToRatio,
  constrainToSquare,
  getGroupResizeAnchor,
  getGroupResizePointer,
  getGroupResizeRect,
} from './createSession';

/**
 * The session at `pointer` with these keys held, which it stores: a release
 * resolves again with `session.modifiers`, the keys of the last move.
 */
export function resolveInteractionSession(
  session: InteractionSession,
  pointer: Point,
  modifiers: Modifiers,
  context: { zoom: number }
): InteractionSession {
  const { zoom } = context;
  const current: InteractionSession = { ...session, modifiers };
  // The snap threshold is in screen pixels, so in canvas units it follows the
  // zoom of each move.
  const threshold = SNAP_THRESHOLD / zoom;
  const snapTo = (candidates: SnapCandidates): Snap | null =>
    snapOff(modifiers) ? null : { candidates, threshold };

  switch (current.kind) {
    case 'create': {
      const shouldSquare = constrain(modifiers) && current.tool !== 'line';
      if (snapOff(modifiers)) {
        const resolved = shouldSquare ? constrainToSquare(current.pointerStart, pointer) : pointer;
        return { ...current, previewItem: getCreatePreview(current.tool, current.itemId, current.pointerStart, resolved), guides: [] };
      }
      const snapped = getSnappedRect(
        { x: pointer.x, y: pointer.y, width: 0, height: 0 },
        current.snap, threshold
      );
      const snappedPointer = { x: snapped.rect.x, y: snapped.rect.y };
      const resolved = shouldSquare ? constrainToSquare(current.pointerStart, snappedPointer) : snappedPointer;
      return {
        ...current,
        previewItem: getCreatePreview(current.tool, current.itemId, current.pointerStart, resolved),
        guides: snapped.guides,
      };
    }
    case 'drag': {
      if (withinClickSlop(current, pointer, zoom)) {
        return { ...current, guides: [] };
      }
      let resolvedPointer = pointer;
      let axisLock = current.axisLock;
      const deltaX = pointer.x - current.pointerStart.x;
      const deltaY = pointer.y - current.pointerStart.y;
      if (constrain(modifiers)) {
        if (!axisLock && reachesAxisLock({ x: deltaX, y: deltaY }, zoom)) {
          axisLock = Math.abs(deltaX) >= Math.abs(deltaY) ? 'x' : 'y';
        }
        if (axisLock === 'x') {
          resolvedPointer = { ...pointer, y: current.pointerStart.y };
        }
        if (axisLock === 'y') {
          resolvedPointer = { ...pointer, x: current.pointerStart.x };
        }
      }
      const next = solveDragSession({
        item: current.originalItem,
        pointerStart: current.pointerStart,
        pointer: resolvedPointer,
        snap: snapTo(current.snap),
      });
      return {
        ...current,
        leftClickSlop: true,
        axisLock,
        previewItem: next.item,
        guides: next.guides,
      };
    }
    case 'resize': {
      const next = solveResizeSession({
        item: current.originalItem as ShapeItem,
        handle: current.handle,
        pointer,
        pointerOffset: current.pointerOffset,
        snap: snapTo(current.snap),
        shiftConstrain: constrain(modifiers),
        scaleContents: scaleContents(modifiers),
      });
      return { ...current, previewItem: next.item, guides: next.guides };
    }
    case 'rotate': {
      const next = solveRotateSession(
        current.originalItem as ShapeItem,
        current.pointerStart,
        pointer,
        constrain(modifiers)
      );
      return { ...current, previewItem: next.item, guides: [] };
    }
    case 'polygon-vertex': {
      const item = current.originalItem as PolygonCanvasItem;
      // Shift keeps the vertex on the line to one of its neighbors: the one
      // whose edge the drag set off along, as a drag picks its axis.
      let edgeLock = current.edgeLock;
      if (constrain(modifiers) && edgeLock === null) {
        const drag = { x: pointer.x - current.pointerStart.x, y: pointer.y - current.pointerStart.y };
        if (reachesAxisLock(drag, zoom)) {
          edgeLock = chooseVertexEdgeLock(item.vertices, item.closed, current.vertexIndex, drag);
        }
      }
      const next = solvePolygonVertexSession({
        item,
        vertexIndex: current.vertexIndex,
        pointer,
        pointerOffset: current.pointerOffset,
        snap: snapTo(current.snap),
        lockNeighborIndex: constrain(modifiers) ? edgeLock : null,
      });
      return { ...current, edgeLock, previewItem: next.item, guides: next.guides };
    }
    case 'marquee':
      return { ...current, currentPointer: pointer };
    case 'group-drag': {
      if (withinClickSlop(current, pointer, zoom)) {
        return { ...current, guides: [] };
      }
      let dragDeltaX = pointer.x - current.pointerStart.x;
      let dragDeltaY = pointer.y - current.pointerStart.y;
      // Shift locks the drag to an axis, as for a single item ('drag' above).
      let axisLock = current.axisLock;
      if (constrain(modifiers)) {
        if (!axisLock && reachesAxisLock({ x: dragDeltaX, y: dragDeltaY }, zoom)) {
          axisLock = Math.abs(dragDeltaX) >= Math.abs(dragDeltaY) ? 'x' : 'y';
        }
        if (axisLock === 'x') {
          dragDeltaY = 0;
        }
        if (axisLock === 'y') {
          dragDeltaX = 0;
        }
      }

      // When the frame is rotated, current.bounds is NOT the AABB.
      // Use the items' actual AABB for snap matching.
      const snapBase = Math.abs(current.frameRotation) >= 0.001
        ? getSelectionRenderBounds(current.originalItems) ?? current.bounds
        : current.bounds;
      const rawSnapRect = {
        x: snapBase.x + dragDeltaX,
        y: snapBase.y + dragDeltaY,
        width: snapBase.width,
        height: snapBase.height,
      };
      const snapped = snapOff(modifiers)
        ? { rect: rawSnapRect, guides: [] }
        : getSnappedRect(rawSnapRect, current.snap, threshold);
      const snapDeltaX = snapped.rect.x - rawSnapRect.x;
      const snapDeltaY = snapped.rect.y - rawSnapRect.y;
      const totalDeltaX = dragDeltaX + snapDeltaX;
      const totalDeltaY = dragDeltaY + snapDeltaY;
      return {
        ...current,
        leftClickSlop: true,
        axisLock,
        currentPointer: {
          x: current.pointerStart.x + totalDeltaX,
          y: current.pointerStart.y + totalDeltaY,
        },
        guides: snapped.guides,
        previewItems: buildGroupDragPreviews(
          current.originalItems,
          totalDeltaX,
          totalDeltaY
        ),
      };
    }
    case 'group-resize': {
      // Guide snapping is intentionally disabled for rotated group resize.
      // Computing snap targets for rotated bounding boxes requires projecting
      // rotated corners onto axis-aligned guides, which is not yet implemented.
      const scalesContents = isScalingResize(current);
      // A corner keeps the ratio by constraining the pointer. A side handle
      // has no anchor corner: when the ratio is locked the frame builders
      // work the other axis out (the lockRatio they are passed below).
      const groupRatioAnchor =
        constrain(modifiers) || scalesContents || current.lockRatio
          ? getGroupResizeAnchor(current.bounds, current.handle)
          : null;
      const groupRatio = current.bounds.width / current.bounds.height;
      // The ratio is the frame's own, so a rotated frame is constrained in its
      // own axes: turn the pointer into them, constrain, and turn it back.
      const frameCenter = {
        x: current.bounds.x + current.bounds.width / 2,
        y: current.bounds.y + current.bounds.height / 2,
      };
      const constrainGroupPointer = (p: Point) =>
        groupRatioAnchor
          ? rotatePoint(
              constrainToRatio(
                groupRatioAnchor,
                rotatePoint(p, frameCenter, -current.frameRotation),
                groupRatio
              ),
              frameCenter,
              current.frameRotation
            )
          : p;
      const buildPreviews = (resolvedPointer: Point) =>
        buildGroupResizePreviews(
          current.originalItems,
          current.bounds,
          current.handle,
          resolvedPointer,
          current.frameRotation,
          // The previews scale their own settings: a text box is measured for
          // its height once its font size is final.
          scalesContents
            ? getUniformScale(
                current.bounds,
                getGroupResizeFrame(current.bounds, current.handle, resolvedPointer, current.frameRotation, false).bounds
              )
            : 1,
          current.lockRatio
        );

      // Everything below works on where the handle is, not where the pointer is.
      const handlePointer = {
        x: pointer.x - current.pointerOffset.x,
        y: pointer.y - current.pointerOffset.y,
      };

      if (snapOff(modifiers) || Math.abs(current.frameRotation) >= 0.001) {
        const constrained = constrainGroupPointer(handlePointer);
        return {
          ...current,
          currentPointer: constrained,
          guides: [],
          previewItems: buildPreviews(constrained),
        };
      }
      const rawRect = getGroupResizeRect(current.bounds, current.handle, constrainGroupPointer(handlePointer));
      const snapped = getResizeSnappedRect(rawRect, current.snap, current.handle, threshold);
      // When the aspect ratio is locked, snapping edges independently would
      // stretch the selection across the snap band, so re-lock it proportionally.
      const resolved = groupRatioAnchor
        ? constrainSnappedRectToRatio(rawRect, snapped, current.handle)
        : snapped;
      const resolvedPointer = getGroupResizePointer(
        resolved.rect,
        current.handle,
        current.bounds
      );
      return {
        ...current,
        currentPointer: resolvedPointer,
        guides: resolved.guides,
        previewItems: buildPreviews(resolvedPointer),
      };
    }
    case 'group-rotate':
      return {
        ...current,
        currentPointer: pointer,
        previewItems: buildGroupRotatePreviews(
          current.originalItems,
          current.bounds,
          current.pointerStart,
          pointer,
          constrain(modifiers) ? current.frameRotation : null
        ),
      };
  }
}
