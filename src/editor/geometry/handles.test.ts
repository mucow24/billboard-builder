import { describe, expect, it } from 'vitest';

import {
  handlePointsForBox,
  handleSides,
  isCornerResizeHandle,
  moveEdgesForHandle,
  RESIZE_HANDLE_NAMES,
  transformBoxCenter,
  type ResizeHandle,
  type TransformBoxHandle,
} from './handles';
import { localToStage, type Point } from './transform2d';

// The handle tables handlePointsForBox replaced, as they were written: an
// item's box about its top-left corner, a group frame about its centre.
function cornerPivotTable(origin: Point, width: number, height: number, rotation: number, offset: number) {
  const local: Record<TransformBoxHandle, Point> = {
    'top-left': { x: 0, y: 0 },
    'top-center': { x: width / 2, y: 0 },
    'top-right': { x: width, y: 0 },
    'middle-left': { x: 0, y: height / 2 },
    'middle-right': { x: width, y: height / 2 },
    'bottom-left': { x: 0, y: height },
    'bottom-center': { x: width / 2, y: height },
    'bottom-right': { x: width, y: height },
    rotater: { x: width / 2, y: -offset },
  };
  return Object.fromEntries(
    Object.entries(local).map(([name, point]) => [name, localToStage(point, origin, rotation)]),
  );
}

function centrePivotTable(bounds: { x: number; y: number; width: number; height: number }, rotation: number, offset: number) {
  const hw = bounds.width / 2;
  const hh = bounds.height / 2;
  const local: Record<TransformBoxHandle, Point> = {
    'top-left': { x: -hw, y: -hh },
    'top-center': { x: 0, y: -hh },
    'top-right': { x: hw, y: -hh },
    'middle-left': { x: -hw, y: 0 },
    'middle-right': { x: hw, y: 0 },
    'bottom-left': { x: -hw, y: hh },
    'bottom-center': { x: 0, y: hh },
    'bottom-right': { x: hw, y: hh },
    rotater: { x: 0, y: -hh - offset },
  };
  const center = { x: bounds.x + hw, y: bounds.y + hh };
  return Object.fromEntries(
    Object.entries(local).map(([name, point]) => [name, localToStage(point, center, rotation)]),
  );
}

const edges = { left: 10, top: 20, right: 110, bottom: 70 };
const point = { x: -5, y: 95 };

describe('handles', () => {
  it.each<[ResizeHandle, string]>([
    ['top-left', 'left top'],
    ['top-center', 'top'],
    ['top-right', 'right top'],
    ['middle-left', 'left'],
    ['middle-right', 'right'],
    ['bottom-left', 'left bottom'],
    ['bottom-center', 'bottom'],
    ['bottom-right', 'right bottom'],
  ])('%s moves its own edges (%s) to the point and leaves the others', (handle, moved) => {
    const sides = handleSides(handle);
    const named = (['left', 'right', 'top', 'bottom'] as const).filter((side) => sides[side]);
    expect(named.join(' ')).toBe(moved);

    expect(moveEdgesForHandle(edges, handle, point)).toEqual({
      left: sides.left ? point.x : edges.left,
      top: sides.top ? point.y : edges.top,
      right: sides.right ? point.x : edges.right,
      bottom: sides.bottom ? point.y : edges.bottom,
    });
  });

  it.each([0, 30, 90, 180, -45, 121.5])(
    'places the handles of a box turned %s degrees exactly where the old tables did, about a corner and about a centre',
    (rotation) => {
      const bounds = { x: 37.25, y: -12.5, width: 211.3, height: 97.7 };
      const offset = 50 / 0.37;

      expect(
        handlePointsForBox(
          { local: { x: 0, y: 0, width: bounds.width, height: bounds.height }, pivot: { x: bounds.x, y: bounds.y }, rotation },
          offset,
        ),
      ).toEqual(cornerPivotTable({ x: bounds.x, y: bounds.y }, bounds.width, bounds.height, rotation, offset));

      const centred = {
        local: { x: -bounds.width / 2, y: -bounds.height / 2, width: bounds.width, height: bounds.height },
        pivot: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
        rotation,
      };
      expect(handlePointsForBox(centred, offset)).toEqual(centrePivotTable(bounds, rotation, offset));
      const center = transformBoxCenter(centred);
      expect(center.x).toBe(centred.pivot.x);
      expect(center.y).toBe(centred.pivot.y);
    },
  );

  it('names eight handles, four of them corners', () => {
    expect(RESIZE_HANDLE_NAMES).toHaveLength(8);
    expect(RESIZE_HANDLE_NAMES.filter(isCornerResizeHandle)).toEqual([
      'top-left',
      'top-right',
      'bottom-left',
      'bottom-right',
    ]);
  });
});
