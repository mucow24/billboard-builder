import { describe, expect, it } from 'vitest';

import { createRectangleItem } from '../document/documentDefaults';
import type { CanvasItem } from '../document/documentTypes';

import {
  buildGroupResizePreviews,
  buildGroupRotatePreviews,
  getGroupResizeFrame,
} from './groupTransforms';
import {
  getItemSelectionPoints,
  getSelectionFrameForRotation,
  getSelectionRenderBounds,
  rotatePoint,
} from './selectionGeometry';
import type { Point, RenderBox } from './transformGeometry';

function centerOf(bounds: RenderBox): Point {
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

// Turns a selection about its frame's centre the way the group rotater does,
// so the frame keeps its bounds and gains the angle.
function turnSelection(items: CanvasItem[], bounds: RenderBox, angle: number): CanvasItem[] {
  const center = centerOf(bounds);
  const above = { x: center.x, y: center.y - 120 };
  return buildGroupRotatePreviews(items, bounds, above, rotatePoint(above, center, angle));
}

function normalizeDegrees(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

describe('resizing a rotated selection frame past its opposite edge', () => {
  // Two rows of different widths, so a mirrored result cannot pass for a
  // scaled one.
  const upright = [
    createRectangleItem({ id: 'wide', x: 100, y: 100, width: 200, height: 50 }),
    createRectangleItem({ id: 'narrow', x: 160, y: 200, width: 140, height: 50 }),
  ];
  const bounds = getSelectionRenderBounds(upright)!;
  const center = centerOf(bounds);
  const left = bounds.x;
  const top = bounds.y;
  const bottom = bounds.y + bounds.height;

  // Pointers are given for the upright frame; each crosses the edge (or, for
  // the corners, one or both edges) opposite its handle.
  const crossings = [
    { handle: 'middle-right', pointer: { x: left - 40, y: center.y } },
    { handle: 'bottom-center', pointer: { x: center.x, y: top - 30 } },
    { handle: 'bottom-right', pointer: { x: left - 40, y: bottom + 20 } },
    { handle: 'bottom-right', pointer: { x: left - 40, y: top - 30 } },
  ];

  for (const angle of [30, 121]) {
    for (const { handle, pointer } of crossings) {
      it(`matches the upright resize, turned ${angle} degrees (${handle} to ${pointer.x},${pointer.y})`, () => {
        const expected = buildGroupResizePreviews(upright, bounds, handle, pointer, 0);
        const turnedPointer = rotatePoint(pointer, center, angle);
        const previews = buildGroupResizePreviews(
          turnSelection(upright, bounds, angle),
          bounds,
          handle,
          turnedPointer,
          angle,
        );

        previews.forEach((preview, index) => {
          // The items stay turned with the frame: no quarter turn, no swapped
          // width and height.
          expect(normalizeDegrees(preview.rotation)).toBeCloseTo(angle, 6);
          expect(preview.width).toBeCloseTo(expected[index].width, 6);
          expect(preview.height).toBeCloseTo(expected[index].height, 6);

          const corners = getItemSelectionPoints(preview);
          getItemSelectionPoints(expected[index]).forEach((corner, cornerIndex) => {
            const turned = rotatePoint(corner, center, angle);
            expect(corners[cornerIndex].x).toBeCloseTo(turned.x, 6);
            expect(corners[cornerIndex].y).toBeCloseTo(turned.y, 6);
          });
        });

        // The frame drawn for the drag still wraps the items.
        const frame = getGroupResizeFrame(bounds, handle, turnedPointer, angle);
        const wrapped = getSelectionFrameForRotation(previews, angle, centerOf(frame.bounds))!;
        expect(wrapped.bounds.x).toBeCloseTo(frame.bounds.x, 6);
        expect(wrapped.bounds.y).toBeCloseTo(frame.bounds.y, 6);
        expect(wrapped.bounds.width).toBeCloseTo(frame.bounds.width, 6);
        expect(wrapped.bounds.height).toBeCloseTo(frame.bounds.height, 6);
      });
    }
  }

  it('keeps a 200x50 row 50 tall at the frame angle (the reported case)', () => {
    const rows = [
      createRectangleItem({ id: 'a', x: 100, y: 100, width: 200, height: 50 }),
      createRectangleItem({ id: 'b', x: 100, y: 200, width: 200, height: 50 }),
    ];
    const rowBounds = getSelectionRenderBounds(rows)!;
    const rowCenter = centerOf(rowBounds);
    const previews = buildGroupResizePreviews(
      turnSelection(rows, rowBounds, 30),
      rowBounds,
      'middle-right',
      rotatePoint({ x: rowBounds.x - 40, y: rowCenter.y }, rowCenter, 30),
      30,
    );
    for (const preview of previews) {
      expect(normalizeDegrees(preview.rotation)).toBeCloseTo(30, 6);
      expect(preview.width).toBeCloseTo(40, 6);
      expect(preview.height).toBeCloseTo(50, 6);
    }
  });
});
