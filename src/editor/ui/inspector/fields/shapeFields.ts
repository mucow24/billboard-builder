import { DEFAULT_LINE_STROKE_WIDTH, MIN_LINE_STROKE_WIDTH } from '../../../document/documentDefaults';
import { FULL_ARC_LENGTH, MIN_ARC_LENGTH } from '../../../document/ellipseArc';
import { mirrorPolygonVerticesHorizontally } from '../../../document/polygonVertices';
import { mirrorGradientAngleHorizontally } from '../../../geometry/gradientGeometry';
import {
  BLUR_SECTION,
  closedSection,
  FILL_SECTION,
  APPEARANCE_SECTION,
  openSection,
  POSITION_X_FIELD,
  POSITION_Y_FIELD,
  ROTATION_FIELD,
  SHADOW_SECTION,
  strokeSection,
} from './commonFields';
import { DIMENSIONS_FIELD } from './dimensionsField';
import type { NumberField, Section } from './fieldTypes';

/** The Stroke section of a closed polygon or a shape: its outline, which 0 removes. */
const OUTLINE_SECTION = strokeSection({
  colorTooltip: 'Color of the outline.',
  widthTooltip: 'Thickness of the outline in pixels. 0 removes it.',
  min: 0,
});

/**
 * Rounds the corners of a polygon or the bends of a line. The two differ only
 * in the section the field sits in and in how its tooltip names what it rounds.
 */
function curveRadiusField(tooltip: string): NumberField {
  return {
    widget: 'number',
    key: 'curveRadius',
    label: 'Curve radius',
    tooltip,
    digits: 1,
    max: 500,
    min: 0,
    slider: true,
    step: 1,
    textMax: Infinity,
    get: (item) => (item.kind === 'polygon' ? item.curveRadius : 0),
    // The normalizer keeps the radius at 0 or more (documentNormalizer.ts).
    set: (_item, curveRadius) => ({ curveRadius }),
  };
}

/** One coordinate of a line's first or last vertex, as a Geometry row. */
function lineEndField(key: 'startX' | 'startY' | 'endX' | 'endY', label: string, tooltip: string): NumberField {
  const axis = key.endsWith('X') ? 'x' : 'y';
  const endIndex = (vertexCount: number) => (key.startsWith('start') ? 0 : vertexCount - 1);
  return {
    widget: 'number',
    key,
    label,
    tooltip,
    digits: 1,
    step: 0.1,
    get: (item) => (item.kind === 'polygon' ? (item.vertices[endIndex(item.vertices.length)]?.[axis] ?? 0) : 0),
    set: (item, value) => {
      if (item.kind !== 'polygon') return {};
      const index = endIndex(item.vertices.length);
      // The normalizer re-derives the item's box from the vertices.
      return {
        vertices: item.vertices.map((vertex, vertexIndex) =>
          vertexIndex === index ? { ...vertex, [axis]: value } : vertex,
        ),
      };
    },
  };
}

/**
 * A line is an open polygon: stroke only, so it has no Fill section, and its
 * Geometry rows are its two ends (its first and last vertex) however many
 * bends lie between them.
 */
export const LINE_SECTIONS: readonly Section[] = [
  APPEARANCE_SECTION,
  strokeSection({
    colorTooltip: 'Color of the line.',
    widthTooltip: 'Thickness of the line in pixels.',
    min: 1,
    // Thinner than the slider goes, like an outline; never 0, as a line is only its stroke.
    textMin: MIN_LINE_STROKE_WIDTH,
  }),
  // Like Polygon and N-gon, a section of its own that starts open.
  openSection('line', 'Line', [
    curveRadiusField(
      'Rounds every bend by this many pixels. 0 gives sharp bends. A straight line has no bends to round: add a point with the + on the line and drag it. Bends next to a short segment round less, as a curve never reaches past the middle of a segment.',
    ),
  ]),
  closedSection('geometry', 'Geometry', [
    lineEndField('startX', 'Start X', "Horizontal position of the line's first point, in pixels from the left edge of the canvas."),
    lineEndField('startY', 'Start Y', "Vertical position of the line's first point, in pixels from the top edge of the canvas."),
    lineEndField('endX', 'End X', "Horizontal position of the line's last point, in pixels from the left edge of the canvas."),
    lineEndField('endY', 'End Y', "Vertical position of the line's last point, in pixels from the top edge of the canvas."),
  ]),
  BLUR_SECTION,
  SHADOW_SECTION,
];

/** A freeform (closed) polygon. Open polygons are lines: see LINE_SECTIONS. */
export const POLYGON_SECTIONS: readonly Section[] = [
  APPEARANCE_SECTION,
  FILL_SECTION,
  OUTLINE_SECTION,
  // Settings only polygons have get a section of their own that starts open,
  // like N-gon's Sides, rather than rows in Geometry, which starts closed.
  openSection('polygon', 'Polygon', [
    curveRadiusField(
      'Rounds every corner by this many pixels. 0 gives sharp corners. Corners next to a short side round less, as a curve never reaches past the middle of a side.',
    ),
    {
      // Like rotating, mirroring rewrites the vertices, so it is a one-click
      // action with no state: a saved "mirrored" flag would stop meaning
      // anything after the next rotate or vertex edit. The gradient flips with
      // the shape, so the result is a true mirror image.
      widget: 'action',
      look: 'mirror',
      key: 'mirror',
      label: 'Mirror',
      tooltip: 'Flip the polygon left to right in place, gradient and all. Click again to flip it back.',
      get: () => null,
      apply: (item) =>
        item.kind === 'polygon'
          ? {
              vertices: mirrorPolygonVerticesHorizontally(item.vertices),
              gradientAngle: mirrorGradientAngleHorizontally(item.gradientAngle),
            }
          : {},
    },
  ]),
  BLUR_SECTION,
  SHADOW_SECTION,
];

const SHAPE_GEOMETRY_FIELDS = [POSITION_X_FIELD, POSITION_Y_FIELD, DIMENSIONS_FIELD, ROTATION_FIELD];

export const ELLIPSE_SECTIONS: readonly Section[] = [
  APPEARANCE_SECTION,
  FILL_SECTION,
  OUTLINE_SECTION,
  // Like N-gon's Sides, the arc shapes the ellipse, so it gets a section of
  // its own that starts open.
  openSection('arc', 'Arc', [
    {
      widget: 'number',
      key: 'arcLength',
      label: 'Arc length',
      tooltip:
        "How much of the ellipse is drawn, in degrees, clockwise from 12 o'clock: 360 is the whole ellipse, 180 a half, 90 a quarter. Rotate the ellipse to move where the arc starts.",
      digits: 1,
      max: FULL_ARC_LENGTH,
      min: 1,
      slider: true,
      step: 1,
      textMax: FULL_ARC_LENGTH,
      textMin: MIN_ARC_LENGTH,
      get: (item) => (item.kind === 'ellipse' ? item.arcLength : FULL_ARC_LENGTH),
      // The normalizer keeps it from MIN_ARC_LENGTH to 360 (documentNormalizer.ts).
      set: (_item, arcLength) => ({ arcLength }),
    },
    {
      widget: 'checkbox',
      key: 'arcClosed',
      label: 'Closed',
      tooltip:
        'Ticked, the arc is a wedge: filled, with its outline running back through the center. Unticked, only the curved edge is drawn, as a line with square-cut ends, and the ellipse has no fill.',
      get: (item) => item.kind !== 'ellipse' || item.arcClosed,
      // An open ellipse is only its stroke: opening one without a stroke
      // gives it a line's, or it would vanish.
      set: (item, arcClosed) =>
        arcClosed || ('strokeWidth' in item && item.strokeWidth > 0)
          ? { arcClosed }
          : { arcClosed, strokeWidth: DEFAULT_LINE_STROKE_WIDTH },
    },
  ]),
  closedSection('geometry', 'Geometry', SHAPE_GEOMETRY_FIELDS),
  BLUR_SECTION,
  SHADOW_SECTION,
];

export const RECTANGLE_SECTIONS: readonly Section[] = [
  APPEARANCE_SECTION,
  FILL_SECTION,
  OUTLINE_SECTION,
  closedSection('geometry', 'Geometry', [
    ...SHAPE_GEOMETRY_FIELDS,
    {
      widget: 'number',
      key: 'cornerRadius',
      label: 'Corner radius',
      tooltip: 'How rounded the corners are, in pixels. 0 gives square corners.',
      digits: 1,
      max: 250,
      min: 0,
      slider: true,
      step: 1,
      textMax: Infinity,
      get: (item) => (item.kind === 'rectangle' ? item.cornerRadius : 0),
      set: (_item, cornerRadius) => ({ cornerRadius }),
    },
  ]),
  BLUR_SECTION,
  SHADOW_SECTION,
];

export const NGON_SECTIONS: readonly Section[] = [
  APPEARANCE_SECTION,
  FILL_SECTION,
  OUTLINE_SECTION,
  // The side count defines the shape, so it gets a section of its own that
  // starts open, rather than a row in Geometry, which starts closed.
  openSection('ngon', 'N-gon', [
    {
      widget: 'number',
      key: 'sides',
      label: 'Sides',
      tooltip: 'Number of sides, from 3 (triangle) upward.',
      digits: 0,
      integer: true,
      max: 12,
      min: 3,
      slider: true,
      step: 1,
      textMax: Infinity,
      get: (item) => (item.kind === 'ngon' ? item.sides : 6),
      // The normalizer makes the count a whole number of at least 3.
      set: (_item, sides) => ({ sides }),
    },
  ]),
  closedSection('geometry', 'Geometry', SHAPE_GEOMETRY_FIELDS),
  BLUR_SECTION,
  SHADOW_SECTION,
];
