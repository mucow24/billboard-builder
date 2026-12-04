import { describe, expect, it } from 'vitest';

import { getRenderBox, translateRenderBox } from './transformGeometry';
import {
  createEllipseItem,
  createLineItem,
  createRectangleItem,
} from '../document/documentDefaults';

describe('transform geometry helpers', () => {
  it('derives a top-left render box for ellipse and rectangle items', () => {
    const rectangle = createRectangleItem({ x: 100, y: 200, width: 240, height: 80 });
    const ellipse = createEllipseItem({ x: 100, y: 200, width: 240, height: 80 });

    expect(getRenderBox(rectangle)).toEqual({
      x: 100,
      y: 200,
      width: 240,
      height: 80,
    });
    expect(getRenderBox(ellipse)).toEqual({
      x: 100,
      y: 200,
      width: 240,
      height: 80,
    });
  });

  it('computes a render box for line items', () => {
    const line = createLineItem({
      vertices: [{ x: 240, y: 120 }, { x: 160, y: 150 }],
    });

    expect(getRenderBox(line)).toEqual({
      x: 160,
      y: 120,
      width: 80,
      height: 30,
    });
  });

  it('translates group frames without recomputing from rendered item bounds', () => {
    expect(translateRenderBox({ x: 100, y: 120, width: 200, height: 40 }, 30, 50)).toEqual({
      x: 130,
      y: 170,
      width: 200,
      height: 40,
    });
  });
});
