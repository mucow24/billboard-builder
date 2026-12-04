import type { Point } from '../../../geometry/transform2d';
import { distanceToPolygonEdges, pointInPolygonVertices } from '../../../geometry/polygonGeometry';

/**
 * Whether a point in a polygon's own box hits it, tested against its
 * straight-edged vertex ring: a closed polygon on its fill and the band of
 * its stroke, an open chain (a line) on a corridor `openChainPad` wide either
 * side of its stroke (`openChainHitPad`, as wide on screen at any zoom).
 */
export function polygonHitTest({
  localVertices,
  closed,
  strokeWidth,
  openChainPad,
}: {
  localVertices: Point[];
  closed: boolean;
  strokeWidth: number;
  openChainPad: number;
}): (x: number, y: number) => boolean {
  if (closed) {
    const rim = strokeWidth / 2;
    return (x, y) =>
      pointInPolygonVertices({ x, y }, localVertices) ||
      (rim > 0 && distanceToPolygonEdges({ x, y }, localVertices, true) <= rim);
  }
  return (x, y) => distanceToPolygonEdges({ x, y }, localVertices, false) <= openChainPad;
}
