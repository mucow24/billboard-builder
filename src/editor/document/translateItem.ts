import type { CanvasItem } from './documentTypes';
import { translatePolygonVertices } from './polygonVertices';

/**
 * The item moved by (`deltaX`, `deltaY`): its x and y, and a polygon's
 * vertices with them, since a polygon's shape is its vertex list. Nothing else
 * changes; a caller that re-derives a polygon's box from its vertices does that
 * itself. Every way of moving an item (nudge, duplicate, paste, drag) goes
 * through here.
 */
export function translateItem<T extends CanvasItem>(item: T, deltaX: number, deltaY: number): T {
  const moved = { ...item, x: item.x + deltaX, y: item.y + deltaY };
  return item.kind === 'polygon'
    ? { ...moved, vertices: translatePolygonVertices(item.vertices, deltaX, deltaY) }
    : moved;
}

/**
 * What moving `item` by (`deltaX`, `deltaY`) changes, for an `update_node`: a
 * polygon's vertices, since the normalizer derives its box from them, and any
 * other item's x and y.
 */
export function moveChanges(item: CanvasItem, deltaX: number, deltaY: number): Partial<CanvasItem> {
  const moved = translateItem(item, deltaX, deltaY);
  return moved.kind === 'polygon' ? { vertices: moved.vertices } : { x: moved.x, y: moved.y };
}
