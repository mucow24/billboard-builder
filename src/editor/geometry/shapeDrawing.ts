import type {
  EllipseCanvasItem,
  NgonCanvasItem,
  PolygonCanvasItem,
  RectangleCanvasItem,
} from '../document/documentTypes';
import { isPartialArc } from '../document/ellipseArc';
import { computeGradientEndpoints, type GradientEndpoints } from '../color/gradientLine';
import { computeNgonPoints } from './ngonGeometry';
import { buildPolygonPathSegments, type PolygonPathSegment } from './polygonGeometry';

/** The items the canvas draws as a path with a fill and a stroke. */
export type ShapeItem = RectangleCanvasItem | EllipseCanvasItem | NgonCanvasItem | PolygonCanvasItem;

/** The outline of a shape, in its own box from (0, 0). */
export type ShapeOutline =
  | { type: 'rect'; width: number; height: number }
  | { type: 'roundRect'; width: number; height: number; radius: number }
  | { type: 'ellipse'; rx: number; ry: number }
  // Part of an ellipse (`ellipseArcPieces`): a wedge through the centre when
  // closed, the curve alone when open.
  | { type: 'ellipseArc'; rx: number; ry: number; arcLength: number; closed: boolean }
  | { type: 'path'; segments: PolygonPathSegment[] };

/** A gradient runs from `from` to `to` along `line`, in the shape's own box. */
export type ShapeFill =
  | { type: 'solid'; color: string }
  | { type: 'gradient'; from: string; to: string; line: GradientEndpoints };

export interface ShapeStroke {
  color: string;
  width: number;
  join: 'miter' | 'round';
}

/**
 * What the canvas draws for a shape: its outline, then its fill, then its
 * stroke, in that order. No fill is an open polygon (a line); no stroke is a
 * width of 0 or a colour that shows nothing.
 */
export interface ShapeDrawing {
  outline: ShapeOutline;
  fill: ShapeFill | null;
  stroke: ShapeStroke | null;
}

function fillOf(item: ShapeItem): ShapeFill {
  const line = computeGradientEndpoints(item, item.width, item.height);
  return line ? { type: 'gradient', from: item.fill, to: item.secondaryFill, line } : { type: 'solid', color: item.fill };
}

/**
 * A shape's stroke, its colour and width, or null where it has none: no width,
 * or no colour, or 'transparent'. The one test the canvas, the SVG export and
 * the ink area all make. (A text's is `textStrokeOf`, which also leaves out a
 * colour whose alpha is 0.)
 */
export function shapeStrokeOf(item: { stroke: string; strokeWidth: number }): { color: string; width: number } | null {
  if (item.strokeWidth > 0 && item.stroke && item.stroke !== 'transparent') {
    return { color: item.stroke, width: item.strokeWidth };
  }
  return null;
}

function strokeOf(item: ShapeItem, join: ShapeStroke['join']): ShapeStroke | null {
  const stroke = shapeStrokeOf(item);
  return stroke && { ...stroke, join };
}

function outlineOf(item: ShapeItem): ShapeOutline | null {
  switch (item.kind) {
    case 'rectangle':
      return item.cornerRadius > 0
        ? { type: 'roundRect', width: item.width, height: item.height, radius: item.cornerRadius }
        : { type: 'rect', width: item.width, height: item.height };
    case 'ellipse':
      // A whole ellipse, open or closed, is drawn as it always was; only its
      // fill tells the two apart (`buildShapeDrawing`).
      return isPartialArc(item)
        ? { type: 'ellipseArc', rx: item.width / 2, ry: item.height / 2, arcLength: item.arcLength, closed: item.arcClosed }
        : { type: 'ellipse', rx: item.width / 2, ry: item.height / 2 };
    case 'ngon': {
      const points = computeNgonPoints(item.width, item.height, item.sides);
      if (points.length === 0) return null;
      return {
        type: 'path',
        segments: [
          ...points.map(({ x, y }, index): PolygonPathSegment => ({ type: index === 0 ? 'move' : 'line', x, y })),
          { type: 'close' },
        ],
      };
    }
    case 'polygon': {
      // Vertices are absolute; the item's container sits at the corner of its
      // box, so the path is in the box's own space, as gradients and filters
      // are.
      const local = item.vertices.map((v) => ({ x: v.x - item.x, y: v.y - item.y }));
      const segments = buildPolygonPathSegments(local, item.curveRadius, item.closed);
      return segments.length === 0 ? null : { type: 'path', segments };
    }
  }
}

/**
 * The drawing of a shape whose scale is folded into its size (`bakeItemScale`),
 * or null where it has nothing to draw (an n-gon without corners, a polygon
 * without a path).
 *
 * Ellipses and polygons join their stroke round, the others mitred. Pixi
 * draws an ellipse as a polygon with the same number of corners per quarter
 * turn whatever its proportions, so the corners at the two ends of a flat
 * ellipse are sharp: mitred, a wide stroke would stick out past the ellipse
 * there (4 px for 200x8 with a 24 px stroke); rounded, it stays half a stroke
 * width from the outline, as in the SVG export. On a polygon round joins keep
 * thin corners clean, and a line's ends stay square-cut (the default butt
 * cap), stopping exactly at its first and last vertex. A wedge's round joins
 * keep its centre corner within half a stroke width of the outline too, and
 * an open arc, which is never filled, ends square-cut as a line does.
 */
export function buildShapeDrawing(item: ShapeItem): ShapeDrawing | null {
  const outline = outlineOf(item);
  if (!outline) return null;
  const join = item.kind === 'ellipse' || item.kind === 'polygon' ? 'round' : 'miter';
  const filled = item.kind === 'polygon' ? item.closed : item.kind !== 'ellipse' || item.arcClosed;
  return { outline, fill: filled ? fillOf(item) : null, stroke: strokeOf(item, join) };
}
