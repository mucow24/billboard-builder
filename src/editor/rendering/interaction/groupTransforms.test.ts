import { describe, expect, it } from 'vitest';

import {
  createImageItem,
  createLineItem,
  createRectangleItem,
  createTextItem,
} from '../../document/documentDefaults';
import { normalizeProjectDocument } from '../../document/documentNormalizer';
import type { CanvasItem, ImageCanvasItem } from '../../document/documentTypes';

import {
  buildGroupDragPreviews,
  buildGroupResizePreviews,
  buildGroupRotatePreviews,
  getGroupResizeFrame,
  getResizedBoundsFromHandle,
} from './groupTransforms';
import {
  getItemSelectionPoints,
  getSelectionFrameForRotation,
  getSelectionRenderBounds,
} from './selectionGeometry';
import { measureWordWrappedTextHeight } from '../../text/textHeight';
import type { Point, RenderBox } from '../../geometry/renderBox';
import { localToStage, rotatePoint } from '../../geometry/transform2d';
import type { ResizeHandle } from '../../geometry/handles';

function centerOf(bounds: RenderBox): Point {
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

// Turns a selection about its frame's centre the way the group rotater does,
// so the frame keeps its bounds and gains the angle.
function turnSelection(items: CanvasItem[], bounds: RenderBox, angle: number): CanvasItem[] {
  const center = centerOf(bounds);
  const above = { x: center.x, y: center.y - 120 };
  return buildGroupRotatePreviews(items, bounds, above, rotatePoint(above, center, angle), null);
}

function normalizeDegrees(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

function boundsOfPoints(points: { x: number; y: number }[]) {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function mapPointBetweenFrames(
  point: { x: number; y: number },
  fromFrame: { bounds: { x: number; y: number; width: number; height: number }; rotation: number },
  toFrame: { bounds: { x: number; y: number; width: number; height: number }; rotation: number }
) {
  const fromCenter = {
    x: fromFrame.bounds.x + fromFrame.bounds.width / 2,
    y: fromFrame.bounds.y + fromFrame.bounds.height / 2,
  };
  const toCenter = {
    x: toFrame.bounds.x + toFrame.bounds.width / 2,
    y: toFrame.bounds.y + toFrame.bounds.height / 2,
  };
  const local = rotatePoint(point, fromCenter, -fromFrame.rotation);
  const normalized = {
    x: (local.x - fromFrame.bounds.x) / Math.max(fromFrame.bounds.width, 1),
    y: (local.y - fromFrame.bounds.y) / Math.max(fromFrame.bounds.height, 1),
  };
  return rotatePoint(
    {
      x: toFrame.bounds.x + normalized.x * toFrame.bounds.width,
      y: toFrame.bounds.y + normalized.y * toFrame.bounds.height,
    },
    toCenter,
    toFrame.rotation
  );
}

function expectedFrameFromHandleDrag(
  bounds: { x: number; y: number; width: number; height: number },
  rotation: number,
  handle: string,
  currentPointer: { x: number; y: number }
) {
  const center = {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  };
  const localPointer = rotatePoint(currentPointer, center, -rotation);
  let left = bounds.x;
  let right = bounds.x + bounds.width;
  let top = bounds.y;
  let bottom = bounds.y + bounds.height;

  if (handle.includes('left')) {
    left = localPointer.x;
  }
  if (handle.includes('right')) {
    right = localPointer.x;
  }
  if (handle.includes('top')) {
    top = localPointer.y;
  }
  if (handle.includes('bottom')) {
    bottom = localPointer.y;
  }
  if (handle === 'top-center' || handle === 'bottom-center') {
    left = bounds.x;
    right = bounds.x + bounds.width;
  }
  if (handle === 'middle-left' || handle === 'middle-right') {
    top = bounds.y;
    bottom = bounds.y + bounds.height;
  }

  const normalizedLeft = Math.min(left, right);
  const normalizedRight = Math.max(left, right);
  const normalizedTop = Math.min(top, bottom);
  const normalizedBottom = Math.max(top, bottom);
  const localCenter = {
    x: (normalizedLeft + normalizedRight) / 2,
    y: (normalizedTop + normalizedBottom) / 2,
  };
  const stageCenter = rotatePoint(localCenter, center, rotation);

  return {
    bounds: {
      x: stageCenter.x - (normalizedRight - normalizedLeft) / 2,
      y: stageCenter.y - (normalizedBottom - normalizedTop) / 2,
      width: normalizedRight - normalizedLeft,
      height: normalizedBottom - normalizedTop,
    },
    rotation,
  };
}

function itemOutlinePoints(item: CanvasItem) {
  if (item.kind === 'polygon') {
    return item.vertices.map((vertex) => ({ x: vertex.x, y: vertex.y }));
  }
  const corners = [
    { x: 0, y: 0 },
    { x: item.width, y: 0 },
    { x: item.width, y: item.height },
    { x: 0, y: item.height },
  ];
  return corners.map((corner) => rotatePoint({ x: item.x + corner.x, y: item.y + corner.y }, { x: item.x, y: item.y }, item.rotation));
}

function assertFrameTightAroundItems(
  items: CanvasItem[],
  frame: { bounds: { x: number; y: number; width: number; height: number }; rotation: number }
) {
  const center = {
    x: frame.bounds.x + frame.bounds.width / 2,
    y: frame.bounds.y + frame.bounds.height / 2,
  };
  const localPoints = items
    .flatMap((item) => itemOutlinePoints(item))
    .map((point) => rotatePoint(point, center, -frame.rotation));
  const xs = localPoints.map((point) => point.x);
  const ys = localPoints.map((point) => point.y);
  expect(Math.min(...xs)).toBeCloseTo(frame.bounds.x, 1);
  expect(Math.max(...xs)).toBeCloseTo(frame.bounds.x + frame.bounds.width, 1);
  expect(Math.min(...ys)).toBeCloseTo(frame.bounds.y, 1);
  expect(Math.max(...ys)).toBeCloseTo(frame.bounds.y + frame.bounds.height, 1);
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
  const crossings: { handle: ResizeHandle; pointer: Point }[] = [
    { handle: 'middle-right', pointer: { x: left - 40, y: center.y } },
    { handle: 'bottom-center', pointer: { x: center.x, y: top - 30 } },
    { handle: 'bottom-right', pointer: { x: left - 40, y: bottom + 20 } },
    { handle: 'bottom-right', pointer: { x: left - 40, y: top - 30 } },
  ];

  for (const angle of [30, 121]) {
    for (const { handle, pointer } of crossings) {
      it(`matches the upright resize, turned ${angle} degrees (${handle} to ${pointer.x},${pointer.y})`, () => {
        const expected = buildGroupResizePreviews(upright, bounds, handle, pointer, 0, 1, false);
        const turnedPointer = rotatePoint(pointer, center, angle);
        const previews = buildGroupResizePreviews(
          turnSelection(upright, bounds, angle),
          bounds,
          handle,
          turnedPointer,
          angle,
          1,
          false,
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
        const frame = getGroupResizeFrame(bounds, handle, turnedPointer, angle, false);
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
      1,
      false,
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
      const [preview, boxPreview] = buildGroupResizePreviews(selection, bounds, 'middle-right', pointer, angle, 1, false);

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
      0,
      1,
      false,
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
      0,
      1,
      false,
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
      const [text, box] = buildGroupResizePreviews(selection, bounds, 'middle-right', pointer, angle, 1, false);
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
      0,
      1,
      false,
    );
    expect(wider.width).toBeCloseTo(480, 6);
    expect(wider.height).toBe(paragraph.height);

    const [taller] = buildGroupResizePreviews(
      pair,
      bounds,
      'bottom-center',
      { x: frameCenter.x, y: bounds.y + bounds.height * 2 },
      0,
      1,
      false,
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
      false,
    );
    if (text.kind !== 'text') throw new Error('Expected the text preview.');
    expect(text.fontSize).toBe(paragraph.fontSize / 2);
    expect(text.width).toBeCloseTo(160, 6);
    expect(text.height).toBe(Math.max(paragraph.height / 2, measureWordWrappedTextHeight(text, text.width)));
    expect(text.height).toBeLessThan(paragraph.height);
  });
});

describe('group transform helpers', () => {
  it('offsets every item in a dragged group, including line endpoints', () => {
    const rectangle = createRectangleItem({ x: 100, y: 120, width: 80, height: 40 });
    const line = createLineItem({ vertices: [{ x: 160, y: 140 }, { x: 260, y: 180 }] });

    const previews = buildGroupDragPreviews([rectangle, line], 25, -15);

    expect(previews[0]).toMatchObject({
      x: 125,
      y: 105,
    });
    expect(previews[1]).toMatchObject({
      vertices: [{ x: 185, y: 125 }, { x: 285, y: 165 }],
      x: 185,
      y: 125,
    });
  });

  it('normalizes resized bounds from side handles and flipped drags', () => {
    const bounds = { x: 100, y: 80, width: 200, height: 120 };

    expect(
      getResizedBoundsFromHandle(bounds, 'middle-right', { x: 360, y: 500 }, false)
    ).toEqual({
      x: 100,
      y: 80,
      width: 260,
      height: 120,
    });
    expect(
      getResizedBoundsFromHandle(bounds, 'top-left', { x: 340, y: 260 }, false)
    ).toEqual({
      x: 300,
      y: 200,
      width: 40,
      height: 60,
    });
  });

  it('resizes group previews proportionally for shapes and lines', () => {
    const rectangle = createRectangleItem({ x: 100, y: 100, width: 80, height: 40 });
    const line = createLineItem({ vertices: [{ x: 180, y: 100 }, { x: 260, y: 140 }] });
    const bounds = { x: 100, y: 100, width: 160, height: 40 };

    const previews = buildGroupResizePreviews(
      [rectangle, line],
      bounds,
      'middle-right',
      { x: 340, y: 120 },
      0,
      1,
      false,
    );

    expect(previews[0]).toMatchObject({
      x: 100,
      y: 100,
      width: 120,
      height: 40,
    });
    expect(previews[1]).toMatchObject({
      vertices: [{ x: 220, y: 100 }, { x: 340, y: 140 }],
      x: 220,
      y: 100,
      width: 120,
      height: 40,
    });
  });

  it('resizes a rotated group along the rotated frame rather than world axes', () => {
    const first = createRectangleItem({ x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ x: 220, y: 100, width: 80, height: 40 });
    const bounds = { x: 100, y: 100, width: 200, height: 40 };
    const center = { x: 200, y: 120 };
    const rotatedItems = buildGroupRotatePreviews(
      [first, second],
      bounds,
      { x: center.x, y: center.y - 100 },
      { x: center.x + 100, y: center.y }, null
    );

    const previews = buildGroupResizePreviews(
      rotatedItems,
      bounds,
      'middle-right',
      { x: center.x, y: center.y + bounds.width / 2 + 80 },
      90,
      1,
      false,
    );
    const previewFrame = getSelectionFrameForRotation(previews, 90, null);
    const expectedFrame = expectedFrameFromHandleDrag(
      bounds,
      90,
      'middle-right',
      { x: center.x, y: center.y + bounds.width / 2 + 80 }
    );

    expect(previewFrame).toEqual(expectedFrame);
  });

  it('computes rotated group resize bounds in frame-local coordinates', () => {
    const bounds = { x: 100, y: 100, width: 200, height: 40 };
    const center = { x: 200, y: 120 };

    expect(
      getGroupResizeFrame(
        bounds,
        'middle-right',
        { x: center.x, y: center.y + bounds.width / 2 + 80 },
        90,
        false,
      ).bounds
    ).toEqual({
      x: 60,
      y: 140,
      width: 280,
      height: 40,
    });
  });

  it('maps rotated group resize previews into the resized frame instead of the original frame center', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createLineItem({ id: 'second', vertices: [{ x: 220, y: 100 }, { x: 300, y: 140 }] });
    const bounds = { x: 100, y: 100, width: 200, height: 40 };
    const rotatedFrame = { bounds, rotation: 90 };

    const rotatedItems = buildGroupRotatePreviews(
      [first, second],
      bounds,
      { x: 200, y: 20 },
      { x: 300, y: 120 }, null
    );
    const previews = buildGroupResizePreviews(
      rotatedItems,
      bounds,
      'middle-right',
      { x: 200, y: 300 },
      90,
      1,
      false,
    );
    const resizedFrame = expectedFrameFromHandleDrag(bounds, 90, 'middle-right', { x: 200, y: 300 });

    expect(getSelectionFrameForRotation(previews, 90, null)).toEqual(resizedFrame);

    const preview = previews[1];
    const rotated = rotatedItems[1];
    if (preview.kind !== 'polygon' || rotated.kind !== 'polygon') {
      throw new Error('Expected line previews.');
    }

    // Both ends of the line map from the rotated frame into the resized one.
    expect(preview.vertices).toHaveLength(2);
    rotated.vertices.forEach((vertex, index) => {
      const expected = mapPointBetweenFrames(vertex, rotatedFrame, resizedFrame);
      expect(preview.vertices[index].x).toBeCloseTo(expected.x, 5);
      expect(preview.vertices[index].y).toBeCloseTo(expected.y, 5);
    });
  });

  it('keeps the rotated resize preview frame anchored to the dragged handle path', () => {
    const first = createRectangleItem({ x: 120, y: 140, width: 120, height: 64 });
    const second = createRectangleItem({ x: 320, y: 180, width: 110, height: 58 });
    const bounds = { x: 120, y: 140, width: 310, height: 98 };
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const radians = (61 * Math.PI) / 180;
    const rotatedItems = buildGroupRotatePreviews(
      [first, second],
      bounds,
      { x: center.x, y: center.y - 120 },
      { x: center.x + 120 * Math.sin(radians), y: center.y - 120 * Math.cos(radians) }, null
    );
    const pointer = { x: center.x + 50, y: center.y + 160 };
    const previews = buildGroupResizePreviews(
      rotatedItems,
      bounds,
      'middle-right',
      pointer,
      61,
      1,
      false,
    );
    const previewFrame = getSelectionFrameForRotation(previews, 61, null);
    const expectedBounds = expectedFrameFromHandleDrag(bounds, 61, 'middle-right', pointer).bounds;

    expect(previewFrame).toEqual({
      bounds: expect.objectContaining({
        x: expect.closeTo(expectedBounds.x, 5),
        y: expect.closeTo(expectedBounds.y, 5),
        width: expect.closeTo(expectedBounds.width, 5),
        height: expect.closeTo(expectedBounds.height, 5),
      }),
      rotation: 61,
    });
  });

  it('rotates group previews for shapes and lines and snaps when requested', () => {
    const rectangle = createRectangleItem({ x: 100, y: 100, width: 80, height: 40 });
    const line = createLineItem({ vertices: [{ x: 180, y: 120 }, { x: 260, y: 120 }] });
    const bounds = getSelectionRenderBounds([rectangle, line]);
    if (!bounds) {
      throw new Error('Expected selection bounds');
    }

    const previews = buildGroupRotatePreviews(
      [rectangle, line],
      bounds,
      { x: bounds.x + bounds.width / 2, y: bounds.y - 100 },
      { x: bounds.x + bounds.width / 2 + 100, y: bounds.y + bounds.height / 2 },
      0
    );

    expect(previews[0]).toMatchObject({
      rotation: 90,
    });
    expect(previews[1]).toMatchObject({
      x: expect.any(Number),
      y: expect.any(Number),
    });
  });

  it('keeps rotated group resize previews tight across handle and angle matrices', () => {
    const handles = [
      'top-left',
      'top-center',
      'top-right',
      'middle-left',
      'middle-right',
      'bottom-left',
      'bottom-center',
      'bottom-right',
    ] as const;
    const angles = [17, 61, 121];
    const baseItems = [
      createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 }),
      createRectangleItem({ id: 'second', x: 240, y: 130, width: 60, height: 70 }),
      createLineItem({ id: 'third', vertices: [{ x: 190, y: 90 }, { x: 330, y: 210 }] }),
    ];
    const bounds = getSelectionRenderBounds(baseItems);
    if (!bounds) {
      throw new Error('Expected base selection bounds.');
    }

    for (const angle of angles) {
      const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      const rotatedItems = buildGroupRotatePreviews(
        baseItems,
        bounds,
        { x: center.x, y: center.y - 120 },
        rotatePoint({ x: center.x, y: center.y - 120 }, center, angle), null
      );

      for (const handle of handles) {
        const pointer = {
          x: center.x + (handle.includes('left') ? -120 : handle.includes('right') ? 120 : 0),
          y: center.y + (handle.includes('top') ? -90 : handle.includes('bottom') ? 90 : 0),
        };
        const previews = buildGroupResizePreviews(rotatedItems, bounds, handle, pointer, angle, 1, false);
        const frame = getSelectionFrameForRotation(previews, angle, center);
        expect(frame, `expected a frame for ${handle} at ${angle} degrees`).toBeTruthy();
        if (!frame) {
          continue;
        }
        assertFrameTightAroundItems(previews, frame);
      }
    }
  });

  it('maps frame-aligned shape corners through group resize previews instead of scaling only the top-left box', () => {
    const item = createRectangleItem({
      x: 160,
      y: 120,
      width: 100,
      height: 60,
      rotation: 0,
    });
    const bounds = { x: 100, y: 100, width: 240, height: 160 };
    const nextBounds = getResizedBoundsFromHandle(bounds, 'middle-right', { x: 420, y: 180 }, false);
    const preview = buildGroupResizePreviews([item], bounds, 'middle-right', { x: 420, y: 180 }, 0, 1, false)[0];
    const expectedCorners = getItemSelectionPoints(item).map((point) =>
      mapPointBetweenFrames(
        point,
        { bounds, rotation: 0 },
        { bounds: nextBounds, rotation: 0 }
      )
    );
    const previewCorners = getItemSelectionPoints(preview);

    previewCorners.forEach((point, index) => {
      expect(point.x).toBeCloseTo(expectedCorners[index].x, 5);
      expect(point.y).toBeCloseTo(expectedCorners[index].y, 5);
    });
  });

  it('resizes a rectangle loaded with a negative scale where it stands, not turned around', () => {
    // The editor never writes a negative scale, but a file can hold one.
    const items = normalizeProjectDocument({
      nodes: [
        { ...createRectangleItem({ id: 'negative', x: 300, y: 100, width: 200, height: 50 }), scaleX: -1 },
        createRectangleItem({ id: 'other', x: 300, y: 300, width: 100, height: 100 }),
      ],
    }).nodes as CanvasItem[];
    const bounds = getSelectionRenderBounds(items)!;
    const pointer = { x: bounds.x + bounds.width * 2, y: bounds.y + bounds.height * 2 };
    const nextBounds = getResizedBoundsFromHandle(bounds, 'bottom-right', pointer, false);
    const [before] = items;
    const [after] = buildGroupResizePreviews(items, bounds, 'bottom-right', pointer, 0, 1, false);

    const expectedCorners = getItemSelectionPoints(before).map((point) =>
      mapPointBetweenFrames(point, { bounds, rotation: 0 }, { bounds: nextBounds, rotation: 0 })
    );
    expect(after.rotation).toBeCloseTo(0, 5);
    expect(getSelectionRenderBounds([after])).toEqual(
      getSelectionRenderBounds([{ ...before, ...boundsOfPoints(expectedCorners), scaleX: 1, scaleY: 1 }])
    );
  });

  it('scales rotated group resize previews into the frame, unmirrored, after the handle crosses the opposite edge', () => {
    const baseItems = [
      createRectangleItem({ id: 'first', x: 120, y: 140, width: 120, height: 64 }),
      createRectangleItem({ id: 'second', x: 320, y: 180, width: 110, height: 58 }),
    ];
    const bounds = { x: 120, y: 140, width: 310, height: 98 };
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const angle = 61;
    const rotatedItems = buildGroupRotatePreviews(
      baseItems,
      bounds,
      { x: center.x, y: center.y - 120 },
      rotatePoint({ x: center.x, y: center.y - 120 }, center, angle), null
    );
    const currentPointer = localToStage({ x: 0, y: 71 }, center, angle);
    const previews = buildGroupResizePreviews(
      rotatedItems,
      bounds,
      'top-center',
      currentPointer,
      angle,
      1,
      false,
    );

    // The pointer is 22 px past the bottom edge, so the frame is the 22 px
    // strip between that edge and the pointer. An upright frame keeps the
    // items the same way up inside it (normalizeRect), and so does a rotated
    // one: each corner maps to its own place in the strip, in order.
    const resizedFrame = expectedFrameFromHandleDrag(bounds, angle, 'top-center', currentPointer);
    expect(resizedFrame.bounds.height).toBeCloseTo(22, 5);
    previews.forEach((preview, index) => {
      const previewPoints = getItemSelectionPoints(preview);
      getItemSelectionPoints(rotatedItems[index]).forEach((point, pointIndex) => {
        const expected = mapPointBetweenFrames(point, { bounds, rotation: angle }, resizedFrame);
        expect(previewPoints[pointIndex].x).toBeCloseTo(expected.x, 5);
        expect(previewPoints[pointIndex].y).toBeCloseTo(expected.y, 5);
      });
      expect(preview.rotation).toBeCloseTo(angle, 5);
    });
  });

  describe('group resize with an image in the selection', () => {
    // A crop-zoomed image: the source is drawn larger than the frame and offset.
    function createZoomedImage(overrides: Partial<ImageCanvasItem>): ImageCanvasItem {
      return {
        ...createImageItem({
          x: 100,
          y: 100,
          width: 200,
          height: 100,
          originalWidth: 400,
          originalHeight: 200,
          src: 'data:image/svg+xml,',
          mimeType: 'image/svg+xml',
        }),
        id: 'image',
        sourceTransform: { x: -50, y: -20, width: 300, height: 150, rotation: 0 },
        ...overrides,
      };
    }

    // The graphic has to keep filling the same part of the frame it did
    // before the resize, or the bounds grow while the picture stays put.
    function expectSourceScaledWithFrame(before: ImageCanvasItem, after: CanvasItem) {
      if (after.kind !== 'image') {
        throw new Error('Expected the image preview to stay an image.');
      }
      const ratioX = after.width / before.width;
      const ratioY = after.height / before.height;
      expect(after.sourceTransform.x).toBeCloseTo(before.sourceTransform.x * ratioX, 5);
      expect(after.sourceTransform.y).toBeCloseTo(before.sourceTransform.y * ratioY, 5);
      expect(after.sourceTransform.width).toBeCloseTo(before.sourceTransform.width * ratioX, 5);
      expect(after.sourceTransform.height).toBeCloseTo(before.sourceTransform.height * ratioY, 5);
      expect(after.sourceTransform.rotation).toBe(before.sourceTransform.rotation);
    }

    it('scales the image source with its frame when the axis-aligned group grows', () => {
      const image = createZoomedImage({});
      const rectangle = createRectangleItem({ id: 'rect', x: 400, y: 100, width: 100, height: 100 });
      const bounds = getSelectionRenderBounds([image, rectangle]);
      if (!bounds) {
        throw new Error('Expected selection bounds.');
      }

      const [preview] = buildGroupResizePreviews(
        [image, rectangle],
        bounds,
        'bottom-right',
        { x: bounds.x + bounds.width * 2, y: bounds.y + bounds.height * 2 },
        0,
        1,
        false,
      );

      expect(preview).toMatchObject({ width: 400, height: 200 });
      expect(preview).toMatchObject({
        sourceTransform: { x: -100, y: -40, width: 600, height: 300, rotation: 0 },
      });
    });

    // Only an image that is free to stretch: one set to preserve its aspect
    // ratio keeps its proportions (interactionSession.groupResizeAspect.test.ts).
    it('scales the image source along one axis for an edge handle', () => {
      const image = createZoomedImage({ preserveAspectRatio: false });
      const rectangle = createRectangleItem({ id: 'rect', x: 400, y: 100, width: 100, height: 100 });
      const bounds = getSelectionRenderBounds([image, rectangle]);
      if (!bounds) {
        throw new Error('Expected selection bounds.');
      }

      const [preview] = buildGroupResizePreviews(
        [image, rectangle],
        bounds,
        'middle-right',
        { x: bounds.x + bounds.width * 2, y: bounds.y },
        0,
        1,
        false,
      );

      expect(preview).toMatchObject({
        width: 400,
        height: 100,
        sourceTransform: { x: -100, y: -20, width: 600, height: 150, rotation: 0 },
      });
    });

    it('scales the image source with a rotated image inside an axis-aligned group', () => {
      const image = createZoomedImage({ rotation: 30 });
      const rectangle = createRectangleItem({ id: 'rect', x: 400, y: 100, width: 100, height: 100 });
      const bounds = getSelectionRenderBounds([image, rectangle]);
      if (!bounds) {
        throw new Error('Expected selection bounds.');
      }

      const [preview] = buildGroupResizePreviews(
        [image, rectangle],
        bounds,
        'bottom-right',
        { x: bounds.x + bounds.width * 1.5, y: bounds.y + bounds.height * 1.5 },
        0,
        1,
        false,
      );

      expect(preview.width).toBeCloseTo(300, 5);
      expectSourceScaledWithFrame(image, preview);
    });

    it('scales the image source when the group frame is rotated', () => {
      const baseItems = [
        createZoomedImage({}),
        createRectangleItem({ id: 'rect', x: 400, y: 100, width: 100, height: 100 }),
      ];
      const bounds = getSelectionRenderBounds(baseItems);
      if (!bounds) {
        throw new Error('Expected selection bounds.');
      }
      const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      const angle = 40;
      const rotatedItems = buildGroupRotatePreviews(
        baseItems,
        bounds,
        { x: center.x, y: center.y - 120 },
        rotatePoint({ x: center.x, y: center.y - 120 }, center, angle), null
      );
      const rotatedImage = rotatedItems[0] as ImageCanvasItem;

      const [preview] = buildGroupResizePreviews(
        rotatedItems,
        bounds,
        'bottom-right',
        localToStage({ x: bounds.width, y: bounds.height * 0.75 }, center, angle),
        angle,
        1,
        false,
      );

      expect(preview.width).toBeGreaterThan(rotatedImage.width);
      expect(preview.height).toBeGreaterThan(rotatedImage.height);
      expectSourceScaledWithFrame(rotatedImage, preview);
    });
  });
});
