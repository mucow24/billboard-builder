import type { Graphics } from 'pixi.js';

import type {
  EllipseCanvasItem,
  NgonCanvasItem,
  PolygonCanvasItem,
  RectangleCanvasItem,
} from '../../../document/documentTypes';
import { computeNgonPoints } from '../../../geometry/ngonGeometry';
import { buildPolygonPathSegments } from '../../../geometry/polygonGeometry';
import { buildPixiGradient } from './shapeGradient';

type GradientCapable =
  | RectangleCanvasItem
  | EllipseCanvasItem
  | NgonCanvasItem
  | PolygonCanvasItem;

// ---------------------------------------------------------------------------
// Individual item drawers
// ---------------------------------------------------------------------------

function applyFillAndStroke(
  g: Graphics,
  item: GradientCapable & { stroke: string; strokeWidth: number },
  width: number,
  height: number,
  join: 'miter' | 'round' = 'miter',
) {
  const grad = buildPixiGradient(item, width, height);
  g.fill(grad ?? item.fill);
  if (item.strokeWidth > 0 && item.stroke && item.stroke !== 'transparent') {
    g.stroke({ color: item.stroke, width: item.strokeWidth, join });
  }
}

export function drawRectangle(g: Graphics, item: RectangleCanvasItem) {
  g.clear();
  if (item.cornerRadius > 0) {
    g.roundRect(0, 0, item.width, item.height, item.cornerRadius);
  } else {
    g.rect(0, 0, item.width, item.height);
  }
  applyFillAndStroke(g, item, item.width, item.height);
}

export function drawEllipse(g: Graphics, item: EllipseCanvasItem) {
  g.clear();
  const rx = item.width / 2;
  const ry = item.height / 2;
  g.ellipse(rx, ry, rx, ry);
  // Pixi draws the ellipse as a polygon with the same number of corners per
  // quarter turn whatever its proportions, so the corners at the two ends of a
  // flat ellipse are sharp. Mitred, a wide stroke would stick out past the
  // ellipse there (4 px for 200x8 with a 24 px stroke); rounded, it stays
  // half a stroke width from the outline, as in the SVG export.
  applyFillAndStroke(g, item, item.width, item.height, 'round');
}

export function drawNgon(g: Graphics, item: NgonCanvasItem) {
  g.clear();
  const pts = computeNgonPoints(item.width, item.height, item.sides);
  if (pts.length === 0) return;
  g.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    g.lineTo(pts[i].x, pts[i].y);
  }
  g.closePath();
  applyFillAndStroke(g, item, item.width, item.height);
}

export function drawPolygon(g: Graphics, item: PolygonCanvasItem) {
  g.clear();
  // Vertices are absolute; the container sits at the derived AABB origin, so
  // draw in local space to keep gradients and filters box-relative.
  const local = item.vertices.map((v) => ({ x: v.x - item.x, y: v.y - item.y }));
  const segments = buildPolygonPathSegments(local, item.curveRadius, item.closed);
  if (segments.length === 0) return;
  for (const segment of segments) {
    switch (segment.type) {
      case 'move':
        g.moveTo(segment.x, segment.y);
        break;
      case 'line':
        g.lineTo(segment.x, segment.y);
        break;
      case 'quad':
        g.quadraticCurveTo(segment.cx, segment.cy, segment.x, segment.y);
        break;
      case 'close':
        g.closePath();
        break;
    }
  }
  if (item.closed) {
    const grad = buildPixiGradient(item, item.width, item.height);
    g.fill(grad ?? item.fill);
  }
  if (item.strokeWidth > 0 && item.stroke && item.stroke !== 'transparent') {
    // Round joins keep thin corners clean. A line's ends stay square-cut
    // (the default butt cap), stopping exactly at its first and last vertex.
    g.stroke({
      color: item.stroke,
      width: item.strokeWidth,
      join: 'round',
    });
  }
}
