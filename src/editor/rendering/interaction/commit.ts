import { buildCreatedItem } from './createdItem';
import type { Point } from '../../geometry/transform2d';
import { groupRotationDelta, getGroupResizeFrame } from './groupTransforms';
import type { RenderBox } from '../../geometry/renderBox';
import { constrain } from './modifiers';
import { createStayedClick, lineTapStayed } from './slop';
import type { CanvasItem, CanvasNode } from '../../document/documentTypes';
import { getScalableStyle } from '../../document/itemStyleScale';
import { isLineItem } from '../../document/polygonVertices';
import {
  type InteractionCommit,
  type InteractionSession,
  type SelectionFrame,
  getCommitChanges,
  isScalingResize,
  withinClickSlop,
} from './interactionSession';
import { getMarqueeSelection } from './createSession';

export function buildInteractionCommit(
  resolved: InteractionSession,
  context: {
    nodes: CanvasNode[];
    pointer: Point;
    canvasBounds: RenderBox;
    /** The viewport zoom: click-versus-drag thresholds are in screen pixels. */
    zoom: number;
  }
): InteractionCommit {
  const { nodes, pointer, zoom } = context;
  // A scaling resize changed the items' pixel-sized settings as well as their
  // boxes, so those are committed too.
  const scaled = isScalingResize(resolved);
  const commitChanges = (item: CanvasItem): Partial<CanvasItem> =>
    scaled ? { ...getCommitChanges(item), ...getScalableStyle(item) } : getCommitChanges(item);

  if (resolved.kind === 'create') {
    // A click (pointer travel within the threshold) always drops the default
    // item centered on the click. The resolver builds a preview on every
    // move — even a sub-threshold one — so committing the preview here would
    // turn a click with 1px of jitter into a 1x1 shape, and made the outcome
    // depend on whether any move event happened to be processed at all.
    const item =
      !resolved.previewItem || createStayedClick(resolved.pointerStart, pointer, zoom)
        ? buildCreatedItem(resolved.tool, resolved.itemId, resolved.pointerStart, pointer, zoom)
        : resolved.previewItem;
    return {
      kind: 'create',
      item,
      nextTool: 'select',
    };
  }

  if (resolved.kind === 'marquee') {
    return {
      kind: 'marquee',
      nodeIds: getMarqueeSelection(resolved, nodes),
    };
  }

  // A press and release on an item whose pointer never left the click slop
  // is a click: it moves nothing (see `withinClickSlop`).
  if ((resolved.kind === 'drag' || resolved.kind === 'group-drag') && withinClickSlop(resolved, pointer, zoom)) {
    return { kind: 'none' };
  }

  if ('previewItems' in resolved) {
    let selectionFrame: SelectionFrame | null = null;

    if (resolved.kind === 'group-drag') {
      selectionFrame = {
        bounds: {
          x: resolved.bounds.x + (resolved.currentPointer.x - resolved.pointerStart.x),
          y: resolved.bounds.y + (resolved.currentPointer.y - resolved.pointerStart.y),
          width: resolved.bounds.width,
          height: resolved.bounds.height,
        },
        rotation: resolved.frameRotation,
      };
    } else if (resolved.kind === 'group-rotate') {
      selectionFrame = {
        bounds: resolved.bounds,
        rotation:
          resolved.frameRotation +
          groupRotationDelta(
            resolved.bounds,
            resolved.pointerStart,
            resolved.currentPointer,
            constrain(resolved.modifiers) ? resolved.frameRotation : null
          ),
      };
    } else if (resolved.kind === 'group-resize') {
      selectionFrame = getGroupResizeFrame(
        resolved.bounds,
        resolved.handle,
        resolved.currentPointer,
        resolved.frameRotation,
        resolved.lockRatio
      );
    }

    return {
      kind: 'group',
      updates: resolved.previewItems.map((item) => ({
        itemId: item.id,
        changes: commitChanges(item),
      })),
      selectionFrame,
    };
  }

  // A tap on a line's "+" adds nothing: only dragging it out splits the line.
  // The "+" sits on the middle of the line, right where a line gets clicked
  // and grabbed, and a point added there by a stray click or the second click
  // of a double-click would be invisible (it lies on the line) yet give the
  // line a transform box and make Delete remove the point instead of the
  // line. A closed polygon's "+" is on its outline, off its body, so a tap
  // there still inserts a point (massimo's semantics).
  if (
    resolved.kind === 'polygon-vertex' &&
    resolved.insertedVertex &&
    isLineItem(resolved.previewItem) &&
    lineTapStayed(resolved.pointerStart, pointer, zoom)
  ) {
    return { kind: 'none' };
  }

  return {
    kind: 'single-item',
    itemId: resolved.itemId,
    changes: commitChanges(resolved.previewItem),
  };
}
