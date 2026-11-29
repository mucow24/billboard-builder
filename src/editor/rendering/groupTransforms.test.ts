import { describe, expect, it } from 'vitest';

import { createRectangleItem, createTextItem } from '../document/documentDefaults';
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
import { measureWordWrappedTextHeight } from './textMeasurement';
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

describe('a rotated item in a group resized along one axis', () => {
  // A 100x100 square turned 45 degrees beside an upright box. Doubling the
  // frame's width turns the square's outline into a rhombus, which no
  // rotated rectangle matches; the preview takes its turn and size from the
  // mapped top and left edges and sits on the rhombus's centre.
  const diamond = createRectangleItem({ id: 'diamond', x: 100, y: 100, width: 100, height: 100, rotation: 45 });
  const box = createRectangleItem({ id: 'box', x: 300, y: 50, width: 100, height: 200 });
  const pair = [diamond, box];
  const bounds = getSelectionRenderBounds(pair)!;
  const frameCenter = centerOf(bounds);

  function cornersCenter(item: CanvasItem): Point {
    const corners = getItemSelectionPoints(item);
    return {
      x: corners.reduce((sum, corner) => sum + corner.x, 0) / corners.length,
      y: corners.reduce((sum, corner) => sum + corner.y, 0) / corners.length,
    };
  }

  // Where doubling the width of a frame turned `angle` degrees puts a point.
  function doubledAlongFrame(point: Point, angle: number): Point {
    const local = rotatePoint(point, frameCenter, -angle);
    return rotatePoint({ x: bounds.x + (local.x - bounds.x) * 2, y: local.y }, frameCenter, angle);
  }

  for (const angle of [0, 30]) {
    it(`keeps the item's centre on the scaled centre (frame at ${angle} degrees)`, () => {
      const selection = angle === 0 ? pair : turnSelection(pair, bounds, angle);
      const pointer = rotatePoint({ x: bounds.x + bounds.width * 2, y: frameCenter.y }, frameCenter, angle);
      const [preview, boxPreview] = buildGroupResizePreviews(selection, bounds, 'middle-right', pointer, angle);

      const expectedCenter = doubledAlongFrame(cornersCenter(selection[0]), angle);
      const center = cornersCenter(preview);
      expect(center.x).toBeCloseTo(expectedCenter.x, 6);
      expect(center.y).toBeCloseTo(expectedCenter.y, 6);

      // Turn and size are those of the mapped top and left edges.
      expect(preview.width).toBeCloseTo(Math.hypot(141.42135623730951, 70.71067811865476), 6);
      expect(preview.height).toBeCloseTo(Math.hypot(141.42135623730951, 70.71067811865476), 6);
      expect(preview.rotation).toBeCloseTo(angle + (Math.atan2(1, 2) * 180) / Math.PI, 6);

      // The box that lines up with the frame is still mapped corner for corner.
      const boxCorners = getItemSelectionPoints(boxPreview);
      getItemSelectionPoints(selection[1]).forEach((corner, index) => {
        const expected = doubledAlongFrame(corner, angle);
        expect(boxCorners[index].x).toBeCloseTo(expected.x, 6);
        expect(boxCorners[index].y).toBeCloseTo(expected.y, 6);
      });
      expect(boxPreview.rotation).toBeCloseTo(angle, 6);
    });
  }

  it('moves the centre along the stretched axis only (the reported case)', () => {
    const [preview] = buildGroupResizePreviews(
      pair,
      bounds,
      'middle-right',
      { x: bounds.x + bounds.width * 2, y: 0 },
    );
    const before = cornersCenter(diamond);
    const center = cornersCenter(preview);
    expect(before.x).toBeCloseTo(100, 6);
    expect(before.y).toBeCloseTo(170.71067811865476, 6);
    expect(center.x).toBeCloseTo(bounds.x + (100 - bounds.x) * 2, 6);
    expect(center.y).toBeCloseTo(170.71067811865476, 6);
  });

  it('leaves exact values on items that stay rectangles', () => {
    // A proportional resize keeps every outline a rectangle, turned or not.
    const [diamondPreview, boxPreview] = buildGroupResizePreviews(
      pair,
      bounds,
      'bottom-right',
      { x: bounds.x + bounds.width * 2, y: bounds.y + bounds.height * 2 },
    );
    expect(diamondPreview).toMatchObject({
      x: bounds.x + (100 - bounds.x) * 2,
      y: bounds.y + (100 - bounds.y) * 2,
      rotation: 45,
    });
    expect(diamondPreview.width).toBeCloseTo(200, 9);
    expect(diamondPreview.height).toBeCloseTo(200, 9);
    expect(boxPreview).toMatchObject({
      x: bounds.x + (300 - bounds.x) * 2,
      y: bounds.y + (50 - bounds.y) * 2,
      width: 200,
      height: 400,
      rotation: 0,
    });
  });
});

describe('a text box in a group resized narrower', () => {
  // A paragraph in a box that just holds it, above a rule of the same width.
  const words = 'One two three four five six seven eight nine ten eleven twelve.';
  const fitted = createTextItem({ id: 'words', x: 100, y: 100, width: 320, height: 1, text: words });
  const paragraph = { ...fitted, height: measureWordWrappedTextHeight(fitted, 320) };
  const rule = createRectangleItem({ id: 'rule', x: 100, y: 300, width: 320, height: 50 });
  const pair = [paragraph, rule];
  const bounds = getSelectionRenderBounds(pair)!;
  const frameCenter = centerOf(bounds);

  for (const angle of [0, 30]) {
    it(`grows the box to hold the rewrapped text, as a single-item resize does (frame at ${angle} degrees)`, () => {
      const selection = angle === 0 ? pair : turnSelection(pair, bounds, angle);
      // The middle-right handle, dragged in to 40% of the frame's width.
      const pointer = rotatePoint({ x: bounds.x + bounds.width * 0.4, y: frameCenter.y }, frameCenter, angle);
      const [text, box] = buildGroupResizePreviews(selection, bounds, 'middle-right', pointer, angle);
      if (text.kind !== 'text') throw new Error('Expected the text preview.');

      expect(text.width).toBeCloseTo(128, 6);
      const needed = measureWordWrappedTextHeight(text, text.width);
      expect(needed).toBeGreaterThan(paragraph.height);
      expect(text.height).toBe(needed);

      // It grows downward along its own axis: the top-left corner and the
      // turn are those of the frame's mapping.
      const expectedOrigin = rotatePoint({ x: 100, y: 100 }, frameCenter, angle);
      expect(text.x).toBeCloseTo(expectedOrigin.x, 6);
      expect(text.y).toBeCloseTo(expectedOrigin.y, 6);
      expect(text.rotation).toBeCloseTo(angle, 6);

      // Other kinds take the frame's height as before.
      expect(box.width).toBeCloseTo(128, 6);
      expect(box.height).toBeCloseTo(50, 6);
    });
  }

  it('leaves the height to the frame when the text still fits', () => {
    const [wider] = buildGroupResizePreviews(
      pair,
      bounds,
      'middle-right',
      { x: bounds.x + bounds.width * 1.5, y: frameCenter.y },
    );
    expect(wider.width).toBeCloseTo(480, 6);
    expect(wider.height).toBe(paragraph.height);

    const [taller] = buildGroupResizePreviews(
      pair,
      bounds,
      'bottom-center',
      { x: frameCenter.x, y: bounds.y + bounds.height * 2 },
    );
    expect(taller.height).toBeCloseTo(paragraph.height * 2, 6);
  });

  it('measures the text at its scaled size in a scaling resize', () => {
    // Halving the frame with Alt halves the font with the box, so the text
    // wraps as it did and the box only needs half its height (to the pixel
    // the line height is rounded to), not the height of the full-size font
    // squeezed into half the width.
    const [text] = buildGroupResizePreviews(
      pair,
      bounds,
      'bottom-right',
      { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
      0,
      0.5,
    );
    if (text.kind !== 'text') throw new Error('Expected the text preview.');
    expect(text.fontSize).toBe(paragraph.fontSize / 2);
    expect(text.width).toBeCloseTo(160, 6);
    expect(text.height).toBe(Math.max(paragraph.height / 2, measureWordWrappedTextHeight(text, text.width)));
    expect(text.height).toBeLessThan(paragraph.height);
  });
});
