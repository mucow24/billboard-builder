import { describe, expect, it } from 'vitest';

import {
  createEllipseItem,
  createLineItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from './documentDefaults';
import type { CanvasItem } from './documentTypes';
import { moveChanges, translateItem } from './translateItem';

describe('translateItem', () => {
  it.each<[string, CanvasItem]>([
    ['rectangle', createRectangleItem({ x: 10, y: 20, rotation: 30, scaleX: 2 })],
    ['ellipse', createEllipseItem({ x: -5, y: 0 })],
    ['text', createTextItem({ x: 0.5, y: 7.25 })],
  ])('moves a %s by its x and y and changes nothing else', (_kind, item) => {
    const moved = translateItem(item, 3, -4);

    expect(moved).toEqual({ ...item, x: item.x + 3, y: item.y - 4 });
    expect(moved).not.toBe(item);
  });

  it.each<[string, CanvasItem & { kind: 'polygon' }]>([
    ['closed polygon', createPolygonItem({ vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 8 }] })],
    ['line', createLineItem({ vertices: [{ x: 1, y: 2 }, { x: 11, y: 12 }] })],
  ])('moves every vertex of a %s with its box', (_kind, item) => {
    const moved = translateItem(item, 3, -4);

    expect(moved).toEqual({
      ...item,
      x: item.x + 3,
      y: item.y - 4,
      vertices: item.vertices.map((vertex) => ({ x: vertex.x + 3, y: vertex.y - 4 })),
    });
  });

  it('keeps the key order of the item, so serialized output is unchanged apart from the moved values', () => {
    const item = createPolygonItem({ vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 8 }] });

    expect(Object.keys(translateItem(item, 1, 1))).toEqual(Object.keys(item));
  });
});

describe('moveChanges', () => {
  it('moves a polygon and a line by their vertices alone, and any other item by its x and y alone', () => {
    const polygon = createPolygonItem({ vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] });
    expect(moveChanges(polygon, 5, -2)).toEqual({
      vertices: [{ x: 5, y: -2 }, { x: 15, y: -2 }, { x: 15, y: 8 }],
    });
    expect(Object.keys(moveChanges(createLineItem(), 5, -2))).toEqual(['vertices']);

    expect(moveChanges(createRectangleItem({ x: 100, y: 50 }), 5, -2)).toEqual({ x: 105, y: 48 });
    expect(moveChanges(createTextItem({ x: 1, y: 2 }), 5, -2)).toEqual({ x: 6, y: 0 });
  });
});
