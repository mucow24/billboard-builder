import { stageToLocal, type Point } from '../../geometry/transform2d';
import {
  distanceToPolygonEdges,
  pointInPolygonVertices,
} from '../../geometry/polygonGeometry';
import { isLineItem, isStraightLine } from '../../document/polygonVertices';
import { ellipseArcHitTest } from '../../geometry/ellipseArcGeometry';
import { getRenderBox } from '../../geometry/renderBox';
import { canvasTextMeasure } from '../../text/canvasTextMeasurer';
import type { RenderableCanvasItem } from './renderAdapter';
import { textItemHitTest } from './textHitArea';

/**
 * How far from an open chain's centre line (canvas units) a press still hits
 * it: 12 screen pixels, or 8 screen pixels past the edge of a wider stroke,
 * whatever the zoom. The Pixi hit area of a line uses the same corridor.
 */
export function openChainHitPad(strokeWidth: number, zoom: number) {
  return Math.max(strokeWidth / 2 + 8 / zoom, 12 / zoom);
}

/** The padded corridor along an open chain's stroke: the Pixi hit area of a line. */
function pointHitsOpenChainCorridor(
  item: Extract<RenderableCanvasItem, { kind: 'polygon' }>,
  point: Point,
  zoom: number,
) {
  return distanceToPolygonEdges(point, item.vertices, false) <= openChainHitPad(item.strokeWidth, zoom);
}

export function pointHitsRenderableItem(item: RenderableCanvasItem, point: Point, zoom: number) {
  if (item.kind === 'polygon') {
    // Match the Pixi hit area: closed hits on fill + stroke band, open hits on
    // a padded corridor along the stroke chain.
    if (item.closed) {
      const rim = item.strokeWidth / 2;
      return (
        pointInPolygonVertices(point, item.vertices) ||
        (rim > 0 && distanceToPolygonEdges(point, item.vertices, true) <= rim)
      );
    }
    if (isStraightLine(item)) {
      // A straight line answers for its whole padded box here, as lines always
      // have: this is what lets a double-click near a thin line inside a group
      // drill into it. Real clicks use the corridor (pointHitsItemHitRegion).
      // The padding is 8 screen pixels at any zoom (`zoom` is the viewport's),
      // or half a wider stroke.
      const pad = Math.max(item.strokeWidth / 2, 8 / zoom);
      const box = getRenderBox(item);
      return (
        point.x >= box.x - pad &&
        point.x <= box.x + box.width + pad &&
        point.y >= box.y - pad &&
        point.y <= box.y + box.height + pad
      );
    }
    return pointHitsOpenChainCorridor(item, point, zoom);
  }

  const renderBox = getRenderBox(item);
  const local = stageToLocal(point, { x: renderBox.x, y: renderBox.y }, item.rotation);
  if (item.kind === 'ellipse') {
    // A wedge or an arc hits on what it draws, as its Pixi hit area does; a
    // whole, closed ellipse on its box, below.
    const hits = ellipseArcHitTest({
      width: renderBox.width,
      height: renderBox.height,
      arcLength: item.arcLength,
      arcClosed: item.arcClosed,
      strokeWidth: item.strokeWidth,
      openChainPad: openChainHitPad(item.strokeWidth, zoom),
    });
    if (hits) return hits(local.x, local.y);
  }
  if (item.kind === 'text') {
    // Its box, and the lines drawn outside it, as its Pixi hit area.
    return textItemHitTest(item, canvasTextMeasure())(local.x, local.y);
  }
  return (
    local.x >= 0 &&
    local.x <= renderBox.width &&
    local.y >= 0 &&
    local.y <= renderBox.height
  );
}

export function getGroupDescendantAtPoint(
  renderedItems: RenderableCanvasItem[],
  groupId: string,
  point: Point,
  zoom: number,
) {
  return renderedItems
    .filter((item) => item.groupPath.includes(groupId))
    .slice()
    .reverse()
    .find((item) => pointHitsRenderableItem(item, point, zoom)) ?? null;
}

/**
 * Whether `point` lands on the item's own hit region. Unlike
 * `pointHitsRenderableItem`, lines use the same narrow corridor as their Pixi
 * hit area (not their bounding box), as a real click on the item would. A
 * generator is counted on its whole box (the normalizer pins it to the
 * canvas), unlike its Pixi hit area, which takes the pointer only where it
 * shows (`generatorShowsAt`). That is on purpose: the Alt-click cycle lists
 * every item under the point, a generator that draws nothing there too, so it
 * can still be reached (CS-32); the lookup for a press on a covered selection
 * skips generators anyway.
 */
function pointHitsItemHitRegion(item: RenderableCanvasItem, point: Point, zoom: number) {
  if (isLineItem(item)) {
    return pointHitsOpenChainCorridor(item, point, zoom);
  }
  return pointHitsRenderableItem(item, point, zoom);
}

/**
 * Every rendered item under `point`, top-most first. Includes locked items and
 * items completely covered by others; hidden items are never rendered, so they
 * never appear. `zoom` is the viewport's: a line's hit corridor is a screen
 * distance.
 */
export function getItemsAtPoint(renderedItems: RenderableCanvasItem[], point: Point, zoom: number) {
  return renderedItems
    .filter((item) => pointHitsItemHitRegion(item, point, zoom))
    .reverse();
}

/** The selected node `item` belongs to: a selected group around it, or itself. */
function getSelectedNodeIdOfItem(item: RenderableCanvasItem, selectedIds: ReadonlySet<string>) {
  const selectedGroupId = item.groupPath.find((groupId) => selectedIds.has(groupId));
  if (selectedGroupId) {
    return selectedGroupId;
  }
  if (selectedIds.has(item.id)) {
    return item.id;
  }
  return selectedIds.has(item.selectableNodeId) ? item.selectableNodeId : null;
}

/**
 * The top-most item under `point` that is part of the current selection, with
 * the selected node it belongs to, or `null` when the selection is not under
 * the point.
 *
 * Locked items and generators are skipped: neither can be dragged, which is
 * all this lookup is used for (see `resolveCoveredSelectionPress`).
 */
export function getSelectedHitAtPoint(
  renderedItems: RenderableCanvasItem[],
  selectedNodeIds: readonly string[],
  point: Point,
  zoom: number,
): { item: RenderableCanvasItem; nodeId: string } | null {
  if (selectedNodeIds.length === 0) {
    return null;
  }
  const selectedIds = new Set(selectedNodeIds);
  for (const item of getItemsAtPoint(renderedItems, point, zoom)) {
    if (item.locked || item.kind === 'generator') {
      continue;
    }
    const nodeId = getSelectedNodeIdOfItem(item, selectedIds);
    if (nodeId) {
      return { item, nodeId };
    }
  }
  return null;
}

/**
 * Resolve a plain press on the item `pressedItemId` at `point` to the covered
 * selection it should drag: the top-most selected item under the point and
 * its selected node. `null` when the press is an ordinary one, because the
 * pressed item is itself part of the selection or the selection is not under
 * the point.
 *
 * A drag that starts on an unselected item covering the selection moves the
 * selection: otherwise an item reached with alt-click could never be dragged
 * from where it is covered. A click (no drag) there still selects the pressed
 * item; that part is the caller's.
 */
export function resolveCoveredSelectionPress(
  renderedItems: RenderableCanvasItem[],
  selectedNodeIds: readonly string[],
  pressedItemId: string,
  point: Point,
  zoom: number,
): { item: RenderableCanvasItem; nodeId: string } | null {
  if (selectedNodeIds.length === 0) {
    return null;
  }
  const pressed = renderedItems.find((item) => item.id === pressedItemId);
  if (!pressed || getSelectedNodeIdOfItem(pressed, new Set(selectedNodeIds))) {
    return null;
  }
  return getSelectedHitAtPoint(renderedItems, selectedNodeIds, point, zoom);
}

/**
 * Resolve an alt-click at `point` to the node it should select, or `null`
 * when nothing is under the point.
 *
 * The items under the point form a stack, top-most first. An item outside any
 * group is one stop. An item in a group is reached through the group: the
 * group is a stop, then each of its items under the point, top-most first (a
 * group inside a group is a stop on the way down, in the same way). So with C
 * over a group of B and D over A, and D not under the point, the stops are C,
 * the group, B, A.
 *
 * - No stop selected: pick what a plain click would pick, the selectable node
 *   of the top-most unlocked item, falling back to the top-most item when
 *   every item under the point is locked.
 * - A stop selected: step to the stop after the last selected one, wrapping
 *   back to the top.
 */
export function getSelectionCycleTargetAtPoint(
  renderedItems: RenderableCanvasItem[],
  selectedNodeIds: readonly string[],
  point: Point,
  zoom: number,
): string | null {
  const hits = getItemsAtPoint(renderedItems, point, zoom);
  if (hits.length === 0) {
    return null;
  }

  // A group's items are contiguous in the stack, so first sight of each node
  // gives the order: a group, what is in it, then what is below it.
  const stops: string[] = [];
  for (const hit of hits) {
    for (const nodeId of [...hit.groupPath, hit.id]) {
      if (!stops.includes(nodeId)) {
        stops.push(nodeId);
      }
    }
  }

  const selectedIds = new Set(selectedNodeIds);
  const lastSelectedIndex = stops.map((nodeId) => selectedIds.has(nodeId)).lastIndexOf(true);
  if (lastSelectedIndex === -1) {
    return (hits.find((item) => !item.locked) ?? hits[0]).selectableNodeId;
  }
  return stops[(lastSelectedIndex + 1) % stops.length];
}
