import { describe, expect, it } from 'vitest';
import type { Snap } from '../../geometry/snapping';
import type { Point } from '../../geometry/transform2d';
import { chooseVertexEdgeLock, snapPolygonVertex } from './vertexSnapping';

// No stage or sibling lines: only the shape's own geometry can snap.
const ownOnly: Snap = { candidates: { vertical: [], horizontal: [] }, threshold: 8 };

const square: Point[] = [
  { x: 100, y: 100 },
  { x: 300, y: 100 },
  { x: 300, y: 300 },
  { x: 100, y: 300 },
];

function expectPoint(actual: Point, expected: Point) {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
}

describe('snapPolygonVertex', () => {
  it('leaves the point alone when snapping is off', () => {
    const result = snapPolygonVertex({
      vertices: square,
      closed: true,
      vertexIndex: 1,
      point: { x: 303, y: 298 },
      snap: null,
      lockNeighborIndex: null,
    });
    expect(result).toEqual({ point: { x: 303, y: 298 }, guides: [] });
  });

  it('snaps to the x and y of a vertex that is not a neighbor', () => {
    const vertices = [
      { x: 100, y: 100 },
      { x: 300, y: 300 },
      { x: 500, y: 100 },
      { x: 700, y: 420 },
    ];
    // Vertex 3's only neighbor is vertex 2; vertex 0 lends its y, vertex 1 its x.
    const byY = snapPolygonVertex({ vertices, closed: false, vertexIndex: 3, point: { x: 760, y: 104 }, snap: ownOnly , lockNeighborIndex: null });
    expect(byY.point).toEqual({ x: 760, y: 100 });
    expect(byY.guides).toEqual([{ orientation: 'horizontal', position: 100 }]);

    const byX = snapPolygonVertex({ vertices, closed: false, vertexIndex: 3, point: { x: 296, y: 520 }, snap: ownOnly , lockNeighborIndex: null });
    expect(byX.point).toEqual({ x: 300, y: 520 });
    expect(byX.guides).toEqual([{ orientation: 'vertical', position: 300 }]);
  });

  it('snaps to both axes at once, each to its nearest line', () => {
    const result = snapPolygonVertex({
      vertices: square,
      closed: true,
      vertexIndex: 1,
      point: { x: 104, y: 295 },
      snap: { candidates: { vertical: [110], horizontal: [] }, threshold: 8 },
      lockNeighborIndex: null,
    });
    expect(result.point).toEqual({ x: 100, y: 300 });
    expect(result.guides).toEqual(
      expect.arrayContaining([
        { orientation: 'vertical', position: 100 },
        { orientation: 'horizontal', position: 300 },
      ]),
    );
  });

  it('snaps onto the slanted line through a neighbor and the vertex beyond it', () => {
    const vertices = [
      { x: 100, y: 100 },
      { x: 200, y: 150 },
      { x: 420, y: 90 },
    ];
    // (300,200) continues the edge from vertex 0 to vertex 1; the pointer is 4.5 off it.
    const result = snapPolygonVertex({ vertices, closed: false, vertexIndex: 2, point: { x: 302, y: 196 }, snap: ownOnly , lockNeighborIndex: null });
    expectPoint(result.point, { x: 300, y: 200 });
    expect(result.guides).toHaveLength(1);
    expect(result.guides[0].frame?.origin).toEqual({ x: 200, y: 150 });
    expect(result.guides[0].frame?.rotation).toBeCloseTo((Math.atan2(50, 100) * 180) / Math.PI, 6);
  });

  it('does not fold the vertex back over the edge it would continue', () => {
    const vertices = [
      { x: 100, y: 100 },
      { x: 200, y: 150 },
      { x: 420, y: 90 },
    ];
    // On the same line, but between vertex 0 and vertex 1.
    const result = snapPolygonVertex({ vertices, closed: false, vertexIndex: 2, point: { x: 162, y: 126 }, snap: ownOnly , lockNeighborIndex: null });
    expect(result.point).toEqual({ x: 162, y: 126 });
  });

  it('snaps onto the slanted line between its two neighbors', () => {
    const vertices = [
      { x: 100, y: 100 },
      { x: 180, y: 60 },
      { x: 300, y: 200 },
      { x: 100, y: 400 },
    ];
    const result = snapPolygonVertex({ vertices, closed: true, vertexIndex: 1, point: { x: 202, y: 146 }, snap: ownOnly , lockNeighborIndex: null });
    expectPoint(result.point, { x: 200, y: 150 });
    expect(result.guides).toHaveLength(1);
  });

  it('snaps to a right angle at a neighbor, against a slanted edge', () => {
    const vertices = [
      { x: 100, y: 100 },
      { x: 200, y: 150 },
      { x: 420, y: 90 },
    ];
    // (150,250) is square to the edge from vertex 0 to vertex 1, at vertex 1.
    const result = snapPolygonVertex({ vertices, closed: false, vertexIndex: 2, point: { x: 154, y: 252 }, snap: ownOnly , lockNeighborIndex: null });
    expectPoint(result.point, { x: 150, y: 250 });
    const edge = { x: 200 - 100, y: 150 - 100 };
    const moved = { x: result.point.x - 200, y: result.point.y - 150 };
    expect(edge.x * moved.x + edge.y * moved.y).toBeCloseTo(0, 6);
    expect(result.guides).toHaveLength(1);
  });

  it('snaps to a right angle at the vertex itself, between its two neighbors', () => {
    const vertices = [
      { x: 100, y: 100 },
      { x: 220, y: 330 },
      { x: 300, y: 100 },
    ];
    // (260,180) sees the two neighbors at a right angle; the pointer is 5 past it.
    const result = snapPolygonVertex({ vertices, closed: false, vertexIndex: 1, point: { x: 263, y: 184 }, snap: ownOnly , lockNeighborIndex: null });
    expectPoint(result.point, { x: 260, y: 180 });
    const toPrev = { x: 100 - result.point.x, y: 100 - result.point.y };
    const toNext = { x: 300 - result.point.x, y: 100 - result.point.y };
    expect(toPrev.x * toNext.x + toPrev.y * toNext.y).toBeCloseTo(0, 6);
    // One guide along each of the two edges.
    expect(result.guides).toHaveLength(2);
  });

  it('lands on the crossing of a slanted snap and an axis snap', () => {
    const vertices = [
      { x: 100, y: 100 },
      { x: 200, y: 150 },
      { x: 420, y: 90 },
    ];
    // The continued edge crosses the stage line y = 203 at x = 306.
    const result = snapPolygonVertex({
      vertices,
      closed: false,
      vertexIndex: 2,
      point: { x: 305, y: 205 },
      snap: { candidates: { vertical: [], horizontal: [203] }, threshold: 8 },
      lockNeighborIndex: null,
    });
    expect(result.point.y).toBe(203);
    expect(result.point.x).toBeCloseTo(306, 6);
    expect(result.guides).toHaveLength(2);
  });

  it('keeps the vertex on the line to the locked neighbor', () => {
    const straight = snapPolygonVertex({
      vertices: square,
      closed: true,
      vertexIndex: 1,
      point: { x: 340, y: 50 },
      snap: null,
      lockNeighborIndex: 2,
    });
    expectPoint(straight.point, { x: 300, y: 50 });

    const slanted = snapPolygonVertex({
      vertices: [
        { x: 100, y: 100 },
        { x: 200, y: 150 },
      ],
      closed: false,
      vertexIndex: 1,
      // (300,200) is on the line; (290,220) is (300,200) moved square to it.
      point: { x: 290, y: 220 },
      snap: null,
      lockNeighborIndex: 0,
    });
    expectPoint(slanted.point, { x: 300, y: 200 });
  });

  it('snaps along the locked line, where it crosses another snap line', () => {
    const vertices = [...square.slice(0, 3), { x: 200, y: 400 }, { x: 100, y: 300 }];
    const result = snapPolygonVertex({
      vertices,
      closed: true,
      vertexIndex: 1,
      point: { x: 330, y: 404 },
      snap: ownOnly,
      lockNeighborIndex: 2,
    });
    expectPoint(result.point, { x: 300, y: 400 });
    expect(result.guides).toEqual([{ orientation: 'horizontal', position: 400 }]);
  });

  it('never snaps a locked vertex onto the neighbor itself', () => {
    const result = snapPolygonVertex({
      vertices: square,
      closed: true,
      vertexIndex: 1,
      point: { x: 330, y: 296 },
      snap: ownOnly,
      lockNeighborIndex: 2,
    });
    expectPoint(result.point, { x: 300, y: 296 });
  });
});

describe('chooseVertexEdgeLock', () => {
  it('picks the neighbor whose edge the drag runs along, in either direction', () => {
    // Vertex 1 (300,100): vertex 0 is to its left, vertex 2 below it.
    expect(chooseVertexEdgeLock(square, true, 1, { x: 1, y: 10 })).toBe(2);
    expect(chooseVertexEdgeLock(square, true, 1, { x: 1, y: -10 })).toBe(2);
    expect(chooseVertexEdgeLock(square, true, 1, { x: -10, y: 1 })).toBe(0);
    expect(chooseVertexEdgeLock(square, true, 1, { x: 10, y: 1 })).toBe(0);
  });

  it('measures against slanted edges, not the stage axes', () => {
    const vertices = [
      { x: 100, y: 100 },
      { x: 200, y: 200 },
      { x: 300, y: 190 },
    ];
    // A drag straight down is nearer the diagonal edge than the nearly flat one.
    expect(chooseVertexEdgeLock(vertices, false, 1, { x: 0, y: 10 })).toBe(0);
    expect(chooseVertexEdgeLock(vertices, false, 1, { x: 10, y: 0 })).toBe(2);
  });

  it('gives the end of a line its one neighbor', () => {
    const vertices = [
      { x: 100, y: 100 },
      { x: 200, y: 150 },
    ];
    expect(chooseVertexEdgeLock(vertices, false, 1, { x: -5, y: 9 })).toBe(0);
    expect(chooseVertexEdgeLock(vertices, false, 0, { x: 3, y: 0 })).toBe(1);
  });
});
