import { describe, expect, it } from 'vitest';

import {
  handleSides,
  isCornerResizeHandle,
  moveEdgesForHandle,
  RESIZE_HANDLE_NAMES,
  type ResizeHandle,
} from './handles';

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
