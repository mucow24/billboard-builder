import { describe, expect, it } from 'vitest';

import { createLineItem, createRectangleItem } from '../../document/documentDefaults';

import { getRigidTurn, getSelectionFrameForRotation, itemIntersectsSelectionRect } from './selectionGeometry';
import { getItemAABB } from '../../geometry/itemBounds';
import { rotatePoint } from '../../geometry/transform2d';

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

describe('selection geometry helpers', () => {
  it('derives a tight rotated selection frame from transformed items', () => {
    const first = createRectangleItem({
      x: 491.95742541744534,
      y: 149.67908016820786,
      width: 162.60692115950522,
      height: 64,
      rotation: 121.16557781446062,
    });
    const second = createRectangleItem({
      x: 317.47841164755494,
      y: 360.87644284358583,
      width: 149.05634439621312,
      height: 58,
      rotation: 121.16557781446062,
    });

    expect(
      getSelectionFrameForRotation(
        [first, second],
        121.16557781446062,
        { x: 424.8487546458423, y: 256.9506172839506 }
      )
    ).toEqual({
      bounds: expect.objectContaining({
        width: expect.closeTo(420.06787966205513, 5),
        height: expect.closeTo(98, 5),
      }),
      rotation: 121.16557781446062,
    });
  });

  it('detects selection intersections for rotated shapes and crossing lines', () => {
    const rotated = createRectangleItem({
      x: 120,
      y: 120,
      width: 80,
      height: 40,
      rotation: 45,
    });
    const line = createLineItem({
      vertices: [{ x: 20, y: 160 }, { x: 220, y: 160 }],
    });

    expect(
      itemIntersectsSelectionRect(rotated, { x: 150, y: 130, width: 20, height: 20 })
    ).toBe(true);
    expect(
      itemIntersectsSelectionRect(line, { x: 100, y: 150, width: 20, height: 20 })
    ).toBe(true);
    expect(
      itemIntersectsSelectionRect(rotated, { x: 260, y: 260, width: 20, height: 20 })
    ).toBe(false);
  });
});

describe('getItemAABB', () => {
  it('returns the same bounds as getRenderBox for an unrotated item', () => {
    const item = createRectangleItem({ x: 100, y: 200, width: 300, height: 150, rotation: 0 });
    const aabb = getItemAABB(item);
    expect(aabb).toEqual({ x: 100, y: 200, width: 300, height: 150 });
  });

  it('returns swapped dimensions for a 90-degree rotated item', () => {
    // A 100x60 rect at (200, 100) rotated 90°:
    // Corners rotate around top-left (200, 100):
    //   (200,100) → (200,100)
    //   (300,100) → (200,200)
    //   (300,160) → (140,200)
    //   (200,160) → (140,100)
    // AABB: x=140, y=100, width=60, height=100
    const item = createRectangleItem({ x: 200, y: 100, width: 100, height: 60, rotation: 90 });
    const aabb = getItemAABB(item);
    expect(aabb.x).toBeCloseTo(140, 5);
    expect(aabb.y).toBeCloseTo(100, 5);
    expect(aabb.width).toBeCloseTo(60, 5);
    expect(aabb.height).toBeCloseTo(100, 5);
  });

  it('returns an expanded AABB for a 45-degree rotated item', () => {
    // A 100x100 square at (0, 0) rotated 45°:
    // The diagonal is 100*sqrt(2) ≈ 141.4
    // The AABB should be larger than the original 100x100
    const item = createRectangleItem({ x: 0, y: 0, width: 100, height: 100, rotation: 45 });
    const aabb = getItemAABB(item);
    // At 45°, a square becomes a diamond; AABB is wider and taller
    expect(aabb.width).toBeGreaterThan(100);
    expect(aabb.height).toBeGreaterThan(100);
    // Both dimensions should be ~141.4 for a square rotated 45°
    expect(aabb.width).toBeCloseTo(141.42, 0);
    expect(aabb.height).toBeCloseTo(141.42, 0);
  });

  it('returns line bounds unchanged (lines have no rotation)', () => {
    const line = createLineItem({ vertices: [{ x: 100, y: 50 }, { x: 300, y: 200 }] });
    const aabb = getItemAABB(line);
    expect(aabb).toEqual({ x: 100, y: 50, width: 200, height: 150 });
  });
});
