import type { CanvasItem } from '../document/documentTypes';
import { getRenderBox, type Point, type RenderBox } from './renderBox';
import { localToStage } from './transform2d';

/**
 * An item's outline as points on the canvas: a polygon's vertices, or the
 * four corners of any other item's box, turned with it.
 */
export function getItemSelectionPoints(item: CanvasItem): Point[] {
  if (item.kind === 'polygon') {
    return item.vertices.map((vertex) => ({ x: vertex.x, y: vertex.y }));
  }
  const box = getRenderBox(item);
  const origin = { x: box.x, y: box.y };
  const corners = [
    { x: 0, y: 0 },
    { x: box.width, y: 0 },
    { x: box.width, y: box.height },
    { x: 0, y: box.height },
  ];
  return corners.map((corner) => localToStage(corner, origin, item.rotation));
}

/**
 * The upright box around an item as drawn, turned: what snapping, the
 * selection frame and Arrange measure an item by.
 */
export function getItemAABB(item: CanvasItem): RenderBox {
  if (Math.abs(item.rotation) < 0.001) {
    return getRenderBox(item);
  }
  const points = getItemSelectionPoints(item);
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    width: Math.max(1, Math.max(...xs) - Math.min(...xs)),
    height: Math.max(1, Math.max(...ys) - Math.min(...ys)),
  };
}
