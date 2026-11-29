import { describe, expect, it } from 'vitest';

import { getRigidTurn, rotatePoint } from './selectionGeometry';

const points = [
  { x: 100, y: 100 },
  { x: 180, y: 100 },
  { x: 180, y: 140 },
  { x: 100, y: 140 },
  { x: 220, y: 100 },
  { x: 300, y: 100 },
  { x: 300, y: 140 },
  { x: 220, y: 140 },
];
const center = { x: 200, y: 120 };

describe('getRigidTurn', () => {
  it('is 0 for points that have not changed or were only moved', () => {
    expect(getRigidTurn(points, points)).toBe(0);
    const moved = points.map((point) => ({ x: point.x + 0.1, y: point.y - 37.3 }));
    expect(getRigidTurn(points, moved)).toBeCloseTo(0, 9);
  });

  it('reports how far the points were turned together, about any centre', () => {
    const turned = points.map((point) => rotatePoint(point, center, 30));
    expect(getRigidTurn(points, turned)).toBeCloseTo(30, 9);
    expect(getRigidTurn(turned, points)).toBeCloseTo(-30, 9);

    const turnedElsewhere = points.map((point) => rotatePoint(point, { x: -500, y: 900 }, 135));
    expect(getRigidTurn(points, turnedElsewhere)).toBeCloseTo(135, 9);
  });

  it('keeps the turn within half a turn either way', () => {
    const turned = points.map((point) => rotatePoint(point, center, 200));
    expect(getRigidTurn(points, turned)).toBeCloseTo(-160, 9);
    expect(getRigidTurn(turned, points)).toBeCloseTo(160, 9);
  });

  it('is null when the points were stretched, or turned in separate parts', () => {
    const stretched = points.map((point) => ({ x: point.x * 1.5, y: point.y }));
    expect(getRigidTurn(points, stretched)).toBeNull();

    // Each rectangle turned about its own top-left corner.
    const turnedSeparately = [
      ...points.slice(0, 4).map((point) => rotatePoint(point, points[0], 30)),
      ...points.slice(4).map((point) => rotatePoint(point, points[4], 30)),
    ];
    expect(getRigidTurn(points, turnedSeparately)).toBeNull();

    const mirrored = points.map((point) => ({ x: 400 - point.x, y: point.y }));
    expect(getRigidTurn(points, mirrored)).toBeNull();
  });

  it('is null when the number of points differs, or there are none', () => {
    expect(getRigidTurn(points, points.slice(1))).toBeNull();
    expect(getRigidTurn([], [])).toBeNull();
  });
});
