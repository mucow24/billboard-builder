import { describe, expect, it } from 'vitest';

import {
  buildGroupDragPreviews,
  buildGroupResizePreviews,
  buildGroupRotatePreviews,
  getGroupResizeBounds,
  getItemSelectionPoints,
  getRenderBox,
  getSelectionFrameForRotation,
  getResizedBoundsFromHandle,
  getSelectionRenderBounds,
  itemIntersectsSelectionRect,
  translateRenderBox,
} from './transformGeometry';
import {
  createEllipseItem,
  createImageItem,
  createLineItem,
  createRectangleItem,
} from '../document/documentDefaults';
import { normalizeProjectDocument } from '../document/documentNormalizer';
import type { CanvasItem, ImageCanvasItem } from '../document/documentTypes';

function boundsOfPoints(points: { x: number; y: number }[]) {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function rotatePoint(point: { x: number; y: number }, origin: { x: number; y: number }, rotation: number) {
  const radians = (rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    x: origin.x + (point.x - origin.x) * cos - (point.y - origin.y) * sin,
    y: origin.y + (point.x - origin.x) * sin + (point.y - origin.y) * cos,
  };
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

function stageToLocal(
  point: { x: number; y: number },
  origin: { x: number; y: number },
  rotation: number
) {
  return {
    x: rotatePoint(point, origin, -rotation).x - origin.x,
    y: rotatePoint(point, origin, -rotation).y - origin.y,
  };
}

function localToStage(
  point: { x: number; y: number },
  origin: { x: number; y: number },
  rotation: number
) {
  return rotatePoint(
    {
      x: origin.x + point.x,
      y: origin.y + point.y,
    },
    origin,
    rotation
  );
}

function getSignedResizeAxes(
  bounds: { x: number; y: number; width: number; height: number },
  rotation: number,
  handle: string,
  currentPointer: { x: number; y: number }
) {
  const center = {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  };
  const localPointer = stageToLocal(currentPointer, center, rotation);
  let left = -bounds.width / 2;
  let right = bounds.width / 2;
  let top = -bounds.height / 2;
  let bottom = bounds.height / 2;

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
    left = -bounds.width / 2;
    right = bounds.width / 2;
  }
  if (handle === 'middle-left' || handle === 'middle-right') {
    top = -bounds.height / 2;
    bottom = bounds.height / 2;
  }

  return {
    center,
    rotation,
    left,
    right,
    top,
    bottom,
  };
}

function mapPointThroughSignedResize(
  point: { x: number; y: number },
  bounds: { x: number; y: number; width: number; height: number },
  rotation: number,
  handle: string,
  currentPointer: { x: number; y: number }
) {
  const axes = getSignedResizeAxes(bounds, rotation, handle, currentPointer);
  const local = stageToLocal(point, axes.center, rotation);
  const normalized = {
    x: (local.x + bounds.width / 2) / Math.max(bounds.width, 1),
    y: (local.y + bounds.height / 2) / Math.max(bounds.height, 1),
  };
  return localToStage(
    {
      x: axes.left + (axes.right - axes.left) * normalized.x,
      y: axes.top + (axes.bottom - axes.top) * normalized.y,
    },
    axes.center,
    rotation
  );
}

function expectPointSetClose(
  actual: Array<{ x: number; y: number }>,
  expected: Array<{ x: number; y: number }>,
  tolerance = 5
) {
  expect(actual).toHaveLength(expected.length);
  const remaining = [...actual];

  for (const target of expected) {
    let matchIndex = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    remaining.forEach((candidate, index) => {
      const deltaX = candidate.x - target.x;
      const deltaY = candidate.y - target.y;
      if (Math.abs(deltaX) > tolerance || Math.abs(deltaY) > tolerance) {
        return;
      }
      const distance = deltaX * deltaX + deltaY * deltaY;
      if (distance < bestDistance) {
        bestDistance = distance;
        matchIndex = index;
      }
    });
    expect(matchIndex).toBeGreaterThanOrEqual(0);
    if (matchIndex >= 0) {
      remaining.splice(matchIndex, 1);
    }
  }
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

describe('transform geometry helpers', () => {
  it('derives a top-left render box for ellipse and rectangle items', () => {
    const rectangle = createRectangleItem({ x: 100, y: 200, width: 240, height: 80 });
    const ellipse = createEllipseItem({ x: 100, y: 200, width: 240, height: 80 });

    expect(getRenderBox(rectangle)).toEqual({
      x: 100,
      y: 200,
      width: 240,
      height: 80,
    });
    expect(getRenderBox(ellipse)).toEqual({
      x: 100,
      y: 200,
      width: 240,
      height: 80,
    });
  });

  it('computes a render box for line items', () => {
    const line = createLineItem({
      vertices: [{ x: 240, y: 120 }, { x: 160, y: 150 }],
    });

    expect(getRenderBox(line)).toEqual({
      x: 160,
      y: 120,
      width: 80,
      height: 30,
    });
  });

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
      getResizedBoundsFromHandle(bounds, 'middle-right', { x: 360, y: 500 })
    ).toEqual({
      x: 100,
      y: 80,
      width: 260,
      height: 120,
    });
    expect(
      getResizedBoundsFromHandle(bounds, 'top-left', { x: 340, y: 260 })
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
      { x: 340, y: 120 }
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
      { x: center.x + 100, y: center.y }
    );

    const previews = buildGroupResizePreviews(
      rotatedItems,
      bounds,
      'middle-right',
      { x: center.x, y: center.y + bounds.width / 2 + 80 },
      90
    );
    const previewFrame = getSelectionFrameForRotation(previews, 90);
    const expectedFrame = expectedFrameFromHandleDrag(
      bounds,
      90,
      'middle-right',
      { x: center.x, y: center.y + bounds.width / 2 + 80 }
    );

    expect(previewFrame).toEqual(expectedFrame);
  });

  it('translates group frames without recomputing from rendered item bounds', () => {
    expect(translateRenderBox({ x: 100, y: 120, width: 200, height: 40 }, 30, 50)).toEqual({
      x: 130,
      y: 170,
      width: 200,
      height: 40,
    });
  });

  it('computes rotated group resize bounds in frame-local coordinates', () => {
    const bounds = { x: 100, y: 100, width: 200, height: 40 };
    const center = { x: 200, y: 120 };

    expect(
      getGroupResizeBounds(
        bounds,
        'middle-right',
        { x: center.x, y: center.y + bounds.width / 2 + 80 },
        90
      )
    ).toEqual({
      x: 60,
      y: 140,
      width: 280,
      height: 40,
    });
  });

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

  it('maps rotated group resize previews into the resized frame instead of the original frame center', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createLineItem({ id: 'second', vertices: [{ x: 220, y: 100 }, { x: 300, y: 140 }] });
    const bounds = { x: 100, y: 100, width: 200, height: 40 };
    const rotatedFrame = { bounds, rotation: 90 };

    const rotatedItems = buildGroupRotatePreviews(
      [first, second],
      bounds,
      { x: 200, y: 20 },
      { x: 300, y: 120 }
    );
    const previews = buildGroupResizePreviews(
      rotatedItems,
      bounds,
      'middle-right',
      { x: 200, y: 300 },
      90
    );
    const resizedFrame = expectedFrameFromHandleDrag(bounds, 90, 'middle-right', { x: 200, y: 300 });

    expect(getSelectionFrameForRotation(previews, 90)).toEqual(resizedFrame);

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
      { x: center.x + 120 * Math.sin(radians), y: center.y - 120 * Math.cos(radians) }
    );
    const pointer = { x: center.x + 50, y: center.y + 160 };
    const previews = buildGroupResizePreviews(
      rotatedItems,
      bounds,
      'middle-right',
      pointer,
      61
    );
    const previewFrame = getSelectionFrameForRotation(previews, 61);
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
      true
    );

    expect(previews[0]).toMatchObject({
      rotation: 90,
    });
    expect(previews[1]).toMatchObject({
      x: expect.any(Number),
      y: expect.any(Number),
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
        rotatePoint({ x: center.x, y: center.y - 120 }, center, angle)
      );

      for (const handle of handles) {
        const pointer = {
          x: center.x + (handle.includes('left') ? -120 : handle.includes('right') ? 120 : 0),
          y: center.y + (handle.includes('top') ? -90 : handle.includes('bottom') ? 90 : 0),
        };
        const previews = buildGroupResizePreviews(rotatedItems, bounds, handle, pointer, angle);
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
    const nextBounds = getResizedBoundsFromHandle(bounds, 'middle-right', { x: 420, y: 180 });
    const preview = buildGroupResizePreviews([item], bounds, 'middle-right', { x: 420, y: 180 })[0];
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
    const nextBounds = getResizedBoundsFromHandle(bounds, 'bottom-right', pointer);
    const [before] = items;
    const [after] = buildGroupResizePreviews(items, bounds, 'bottom-right', pointer);

    const expectedCorners = getItemSelectionPoints(before).map((point) =>
      mapPointBetweenFrames(point, { bounds, rotation: 0 }, { bounds: nextBounds, rotation: 0 })
    );
    expect(after.rotation).toBeCloseTo(0, 5);
    expect(getSelectionRenderBounds([after])).toEqual(
      getSelectionRenderBounds([{ ...before, ...boundsOfPoints(expectedCorners), scaleX: 1, scaleY: 1 }])
    );
  });

  it('keeps rotated group resize previews following signed handle motion after crossing the center', () => {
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
      rotatePoint({ x: center.x, y: center.y - 120 }, center, angle)
    );
    const currentPointer = localToStage({ x: 0, y: 71 }, center, angle);
    const previews = buildGroupResizePreviews(
      rotatedItems,
      bounds,
      'top-center',
      currentPointer,
      angle
    );

    previews.forEach((preview, index) => {
      const expectedPoints = getItemSelectionPoints(rotatedItems[index]).map((point) =>
        mapPointThroughSignedResize(point, bounds, angle, 'top-center', currentPointer)
      );
      expectPointSetClose(getItemSelectionPoints(preview), expectedPoints);
    });
  });

  describe('group resize with an image in the selection', () => {
    // A crop-zoomed image: the source is drawn larger than the frame and offset.
    function createZoomedImage(overrides: Partial<ImageCanvasItem> = {}): ImageCanvasItem {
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
      const image = createZoomedImage();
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
      );

      expect(preview).toMatchObject({ width: 400, height: 200 });
      expect(preview).toMatchObject({
        sourceTransform: { x: -100, y: -40, width: 600, height: 300, rotation: 0 },
      });
    });

    it('scales the image source along one axis for an edge handle', () => {
      const image = createZoomedImage();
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
      );

      expect(preview.width).toBeCloseTo(300, 5);
      expectSourceScaledWithFrame(image, preview);
    });

    it('scales the image source when the group frame is rotated', () => {
      const baseItems = [
        createZoomedImage(),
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
        rotatePoint({ x: center.x, y: center.y - 120 }, center, angle)
      );
      const rotatedImage = rotatedItems[0] as ImageCanvasItem;

      const [preview] = buildGroupResizePreviews(
        rotatedItems,
        bounds,
        'bottom-right',
        localToStage({ x: bounds.width, y: bounds.height * 0.75 }, center, angle),
        angle,
      );

      expect(preview.width).toBeGreaterThan(rotatedImage.width);
      expect(preview.height).toBeGreaterThan(rotatedImage.height);
      expectSourceScaledWithFrame(rotatedImage, preview);
    });
  });
});
