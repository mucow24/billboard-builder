import { describe, expect, it } from 'vitest';

import { edgeVignetteDarkness } from './vignetteGenerator';

// A 1000 x 600 canvas whose darkening reaches 100 px in from each edge.
const W = 1000;
const H = 600;
const REACH = 100;
const darkness = (shape: 'edges' | 'rounded', x: number, y: number) => edgeVignetteDarkness(shape, x, y, W, H, REACH);

describe('edge vignettes', () => {
  it.each(['edges', 'rounded'] as const)('%s: clear inside the reach, darkening straight in from an edge, full at it', (shape) => {
    expect(darkness(shape, W / 2, H / 2)).toBe(0);
    expect(darkness(shape, 150, H / 2)).toBe(0);
    expect(darkness(shape, 100, H / 2)).toBe(0);
    expect(darkness(shape, 75, H / 2)).toBeCloseTo(0.25);
    expect(darkness(shape, W / 2, 50)).toBeCloseTo(0.5);
    expect(darkness(shape, W - 25, H / 2)).toBeCloseTo(0.75);
    expect(darkness(shape, W / 2, H)).toBe(1);
  });

  it('edges: lines of equal darkness turn a square corner', () => {
    // Along the line half way into the reach, a corner point is as dark as
    // the middle of either side: the line runs straight into the corner.
    expect(darkness('edges', 50, 50)).toBeCloseTo(0.5);
    expect(darkness('edges', 50, 80)).toBeCloseTo(0.5);
    expect(darkness('edges', 80, 50)).toBeCloseTo(0.5);
    expect(darkness('edges', 70, 70)).toBeCloseTo(0.3);
  });

  it('rounded: lines of equal darkness round the corner about the clear area', () => {
    // The point 50 px from the clear area's corner, along the diagonal, is
    // half dark, as a side is 50 px in; the square corner point is darker.
    const along = 100 - 50 / Math.SQRT2;
    expect(darkness('rounded', along, along)).toBeCloseTo(0.5);
    expect(darkness('rounded', 50, 50)).toBeCloseTo(Math.SQRT1_2);
    // Past the reach from the clear area's corner it is at its darkest, so
    // the canvas's own corner is.
    expect(darkness('rounded', 5, 5)).toBe(1);
  });

  it('draws nothing for a reach of 0 or less', () => {
    expect(edgeVignetteDarkness('edges', 0, 0, W, H, 0)).toBe(0);
    expect(edgeVignetteDarkness('rounded', 0, 0, W, H, -5)).toBe(0);
  });
});
