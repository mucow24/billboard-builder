import { describe, expect, it } from 'vitest';

import {
  createEllipseItem,
  createLineItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
} from '../document/documentDefaults';
import { computeGradientEndpoints } from '../color/gradientLine';
import { buildShapeDrawing, type ShapeItem } from './shapeDrawing';

const box = { x: 100, y: 50, width: 80, height: 40 };
const stroked = { stroke: '#112233', strokeWidth: 4 };

describe('buildShapeDrawing', () => {
  it.each<[string, 'miter' | 'round', ShapeItem]>([
    ['rectangle', 'miter', createRectangleItem({ ...box, ...stroked, fill: '#ff0000' })],
    ['ellipse', 'round', createEllipseItem({ ...box, ...stroked, fill: '#ff0000' })],
    ['n-gon', 'miter', createNgonItem({ ...box, ...stroked, fill: '#ff0000', sides: 5 })],
    [
      'closed polygon',
      'round',
      createPolygonItem({
        ...box,
        ...stroked,
        fill: '#ff0000',
        vertices: [{ x: 100, y: 50 }, { x: 180, y: 50 }, { x: 140, y: 90 }],
        closed: true,
      }),
    ],
  ])('fills a %s solid and strokes it with %s joins', (_kind, join, item) => {
    const drawing = buildShapeDrawing(item);
    expect(drawing?.fill).toEqual({ type: 'solid', color: '#ff0000' });
    expect(drawing?.stroke).toEqual({ color: '#112233', width: 4, join });
  });

  it('gives a rectangle a square outline, or a rounded one with a corner radius', () => {
    expect(buildShapeDrawing(createRectangleItem({ ...box, cornerRadius: 0 }))?.outline).toEqual({ type: 'rect', width: 80, height: 40 });
    expect(buildShapeDrawing(createRectangleItem({ ...box, cornerRadius: 6 }))?.outline).toEqual({
      type: 'roundRect',
      width: 80,
      height: 40,
      radius: 6,
    });
  });

  it('centres an ellipse in its box', () => {
    expect(buildShapeDrawing(createEllipseItem(box))?.outline).toEqual({ type: 'ellipse', rx: 40, ry: 20 });
  });

  it('draws part of an ellipse as a wedge, filled, or as an open arc, never filled', () => {
    const wedge = buildShapeDrawing(createEllipseItem({ ...box, ...stroked, fill: '#ff0000', arcLength: 90 }));
    expect(wedge?.outline).toEqual({ type: 'ellipseArc', rx: 40, ry: 20, arcLength: 90, closed: true });
    expect(wedge?.fill).toEqual({ type: 'solid', color: '#ff0000' });
    expect(wedge?.stroke?.join).toBe('round');

    const arc = buildShapeDrawing(createEllipseItem({ ...box, ...stroked, arcLength: 90, arcClosed: false }));
    expect(arc?.outline).toEqual({ type: 'ellipseArc', rx: 40, ry: 20, arcLength: 90, closed: false });
    expect(arc?.fill).toBeNull();
  });

  it('draws a whole ellipse as it always was, unfilled when open', () => {
    const ring = buildShapeDrawing(createEllipseItem({ ...box, ...stroked, arcClosed: false }));
    expect(ring?.outline).toEqual({ type: 'ellipse', rx: 40, ry: 20 });
    expect(ring?.fill).toBeNull();
    expect(ring?.stroke).toEqual({ color: '#112233', width: 4, join: 'round' });
  });

  it("draws an n-gon's corners as one closed path", () => {
    const outline = buildShapeDrawing(createNgonItem({ ...box, sides: 3 }))?.outline;
    expect(outline?.type).toBe('path');
    const segments = outline?.type === 'path' ? outline.segments : [];
    expect(segments.map((segment) => segment.type)).toEqual(['move', 'line', 'line', 'close']);
  });

  it('draws a polygon in its own box, not on the canvas', () => {
    const outline = buildShapeDrawing(
      createPolygonItem({ ...box, vertices: [{ x: 100, y: 50 }, { x: 180, y: 50 }, { x: 140, y: 90 }], closed: true, curveRadius: 0 }),
    )?.outline;
    expect(outline).toEqual({
      type: 'path',
      segments: [
        { type: 'move', x: 0, y: 0 },
        { type: 'line', x: 80, y: 0 },
        { type: 'line', x: 40, y: 40 },
        { type: 'close' },
      ],
    });
  });

  it('gives a line (an open polygon) no fill, and a round-joined stroke', () => {
    const line = createLineItem({ ...stroked, fill: '#ff0000' });
    const drawing = buildShapeDrawing(line);
    expect(drawing?.fill).toBeNull();
    expect(drawing?.stroke?.join).toBe('round');
  });

  it.each([
    ['a width of 0', { stroke: '#112233', strokeWidth: 0 }],
    ['no colour', { stroke: '', strokeWidth: 4 }],
    ['a transparent colour', { stroke: 'transparent', strokeWidth: 4 }],
  ])('draws no stroke for %s', (_case, stroke) => {
    expect(buildShapeDrawing(createRectangleItem({ ...box, ...stroke }))?.stroke).toBeNull();
  });

  it('fills with a gradient along the line the SVG export uses, in the box', () => {
    const item = createEllipseItem({ ...box, fill: '#ff0000', secondaryFill: '#0000ff', gradientEnabled: true, gradientAngle: 30 });
    expect(buildShapeDrawing(item)?.fill).toEqual({
      type: 'gradient',
      from: '#ff0000',
      to: '#0000ff',
      line: computeGradientEndpoints(item, 80, 40),
    });
  });

  it('has nothing to draw for an n-gon without corners or a polygon without a path', () => {
    expect(buildShapeDrawing({ ...createNgonItem(box), sides: 0 })).toBeNull();
    expect(buildShapeDrawing({ ...createPolygonItem(box), vertices: [{ x: 1, y: 1 }], closed: false })).toBeNull();
  });
});
