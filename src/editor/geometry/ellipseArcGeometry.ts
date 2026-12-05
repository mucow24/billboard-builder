/**
 * The geometry of an ellipse drawn in part (`arcLength` under 360): a wedge
 * when closed, an arc when open. The canvas, the SVG export and hit testing
 * all take their shape from here, in the item's own box from (0, 0).
 *
 * Angles are degrees, clockwise from 12 o'clock. On a stretched ellipse an
 * angle is the circle's, stretched with the box (the parametric angle), so a
 * quarter always ends on one of the box's axes.
 */
import type { EllipseCanvasItem } from '../document/documentTypes';
import { FULL_ARC_LENGTH, isPartialArc } from '../document/ellipseArc';
import { distanceToPolygonEdges, pointInPolygonVertices } from './polygonGeometry';
import type { Point } from './transform2d';

/** The point at `degrees` on the ellipse inscribed in a box of radii `rx` and `ry`. */
export function ellipseArcPoint(rx: number, ry: number, degrees: number): Point {
  const angle = (degrees * Math.PI) / 180;
  return { x: rx + rx * Math.sin(angle), y: ry - ry * Math.cos(angle) };
}

/**
 * The curve of an arc as elliptical arc pieces: where it starts (12 o'clock),
 * then the end of each piece, none longer than a quarter turn. Each piece is
 * an SVG `A rx ry 0 0 1 x y` (small arc, clockwise), which both Pixi's
 * `arcToSvg` and the SVG export take: a piece of a quarter turn or less never
 * needs the large-arc flag, and never starts where it ends, as a single arc of
 * nearly a whole turn would.
 */
export function ellipseArcPieces(rx: number, ry: number, arcLength: number): { start: Point; ends: Point[] } {
  const count = Math.max(1, Math.ceil(arcLength / 90));
  const ends = Array.from({ length: count }, (_, index) => ellipseArcPoint(rx, ry, (arcLength * (index + 1)) / count));
  return { start: ellipseArcPoint(rx, ry, 0), ends };
}

// Points along a curve for hit testing, at most this many degrees apart: on a
// radius of 2000 the chord strays under half a canvas pixel from the curve.
const HIT_STEP_DEGREES = 2;

/** Points along the curve from 0 to `arcLength` degrees, both ends included. */
function ellipseArcPoints(rx: number, ry: number, arcLength: number): Point[] {
  const steps = Math.max(1, Math.ceil(arcLength / HIT_STEP_DEGREES));
  return Array.from({ length: steps + 1 }, (_, index) => ellipseArcPoint(rx, ry, (arcLength * index) / steps));
}

/**
 * Whether a point in an ellipse's own box hits what it draws, or null where
 * the whole box answers (a whole, closed ellipse, hit on its box as it always
 * has been).
 *
 * A wedge hits on its area and the band of its outline; an open arc, which is
 * only its stroke, on a corridor `openChainPad` wide either side of the curve,
 * as a line does (`openChainHitPad`).
 */
export function ellipseArcHitTest({
  width,
  height,
  arcLength,
  arcClosed,
  strokeWidth,
  openChainPad,
}: Pick<EllipseCanvasItem, 'width' | 'height' | 'arcLength' | 'arcClosed' | 'strokeWidth'> & {
  openChainPad: number;
}): ((x: number, y: number) => boolean) | null {
  if (arcClosed && !isPartialArc({ arcLength })) return null;
  const rx = width / 2;
  const ry = height / 2;
  const curve = ellipseArcPoints(rx, ry, Math.min(arcLength, FULL_ARC_LENGTH));
  if (!arcClosed) {
    return (x, y) => distanceToPolygonEdges({ x, y }, curve, false) <= openChainPad;
  }
  const wedge = [{ x: rx, y: ry }, ...curve];
  const rim = strokeWidth / 2;
  return (x, y) =>
    pointInPolygonVertices({ x, y }, wedge) || (rim > 0 && distanceToPolygonEdges({ x, y }, wedge, true) <= rim);
}

/**
 * The SVG path data of a wedge (closed) or an arc (open) of less than a whole
 * turn, in the ellipse's box. A wedge runs from the centre out to 12 o'clock,
 * along the curve, and back to the centre.
 */
export function ellipseArcPathData(
  rx: number,
  ry: number,
  arcLength: number,
  closed: boolean,
  fmt: (value: number) => string,
): string {
  const { start, ends } = ellipseArcPieces(rx, ry, arcLength);
  const arcs = ends.map((end) => `A${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(end.x)} ${fmt(end.y)}`).join(' ');
  const from = `${fmt(start.x)} ${fmt(start.y)}`;
  return closed ? `M${fmt(rx)} ${fmt(ry)} L${from} ${arcs} Z` : `M${from} ${arcs}`;
}
