import { describe, expect, it } from 'vitest';

import { polygonHitTest } from './itemHitArea';

const triangle = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 0, y: 100 },
];

describe('polygonHitTest', () => {
  it('hits a closed polygon on its fill, and not outside it without a stroke', () => {
    const hits = polygonHitTest({ localVertices: triangle, closed: true, strokeWidth: 0, openChainPad: 0 });
    expect(hits(10, 10)).toBe(true);
    expect(hits(60, 60)).toBe(false);
    expect(hits(-1, 50)).toBe(false);
  });

  it('hits a closed polygon on the outer half of its stroke, and no further', () => {
    const hits = polygonHitTest({ localVertices: triangle, closed: true, strokeWidth: 10, openChainPad: 0 });
    expect(hits(-5, 50)).toBe(true);
    expect(hits(-5.5, 50)).toBe(false);
  });

  it('hits an open chain only on the corridor along it, not on the area it encloses', () => {
    const hits = polygonHitTest({ localVertices: triangle, closed: false, strokeWidth: 2, openChainPad: 6 });
    expect(hits(50, 6)).toBe(true);
    expect(hits(50, 6.5)).toBe(false);
    // The closing edge is not part of a line.
    expect(hits(0, 50)).toBe(false);
    expect(hits(50, 50)).toBe(true);
    expect(hits(10, 10)).toBe(false);
  });
});
