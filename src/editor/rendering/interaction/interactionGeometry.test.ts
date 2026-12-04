import { describe, expect, it } from 'vitest';

import {
  buildCreatedItem,
  getCreatePreview,
  getPolygonVertexHandleRects,
  getSelectionOutlinePoints,
  getShapeHandlePoints,
  isCreateTool,
  solveDragSession,
  solvePolygonVertexSession,
  solveResizeSession,
  solveRotateSession,
} from './interactionGeometry';
import { localToStage, rotateVector } from '../../geometry/transform2d';
import {
  createImageItem,
  createLineItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../../document/documentDefaults';
import type {
  CanvasItem,
  ImageCanvasItem,
  PolygonCanvasItem,
  SnapRect,
  TextCanvasItem,
} from '../../document/documentTypes';
import { buildSnapCandidates, SNAP_THRESHOLD, type Snap } from '../../geometry/snapping';
import { getItemAABB } from './selectionGeometry';
import { measureWordWrappedTextHeight } from '../../text/textHeight';

/** Snapping to the stage and the given items, with their lines built as a press builds them. */
function snapAmong(siblings: CanvasItem[], stageRect: SnapRect, threshold = SNAP_THRESHOLD): Snap {
  return { candidates: buildSnapCandidates(siblings.map(getItemAABB), stageRect), threshold };
}

describe('interaction geometry', () => {
  it('creates normalized rectangle bounds regardless of drag direction', () => {
    const item = buildCreatedItem('rectangle', { x: 320, y: 240 }, { x: 120, y: 140 });

    expect(item).toMatchObject({
      kind: 'rectangle',
      x: 120,
      y: 140,
      width: 200,
      height: 100,
    });
  });

  it('creates a centered default item for click-without-drag', () => {
    const item = buildCreatedItem('text', { x: 400, y: 240 }, { x: 401, y: 241 });

    expect(item.kind).toBe('text');
    expect(item.x + item.width / 2).toBeCloseTo(400, 0);
    expect(item.y + item.height / 2).toBeCloseTo(240, 0);
  });

  it('keeps the create preview anchored to the drag origin before click fallback applies', () => {
    const item = getCreatePreview('rectangle', { x: 400, y: 240 }, { x: 402, y: 242 });

    expect(item).toMatchObject({
      kind: 'rectangle',
      x: 400,
      y: 240,
      width: 2,
      height: 2,
    });
  });

  it('keeps the fixed bottom edge pinned while top-center resize crosses through zero', () => {
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 240,
      height: 120,
    });
    const handle = getShapeHandlePoints(item)['top-center'];
    const result = solveResizeSession({
      item,
      handle: 'top-center',
      pointer: { x: handle.x, y: item.y + item.height + 60 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([], { x: 0, y: 0, width: 1200, height: 600 }),
      shiftConstrain: false,
      scaleContents: false,
    });

    expect(result.item.y).toBeCloseTo(240, 0);
    expect(result.item.height).toBeCloseTo(60, 0);
    expect(result.item.y + result.item.height).toBeCloseTo(300, 0);
  });

  it('keeps the fixed right edge pinned while middle-left resize crosses through zero', () => {
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 240,
      height: 120,
    });
    const handle = getShapeHandlePoints(item)['middle-left'];
    const result = solveResizeSession({
      item,
      handle: 'middle-left',
      pointer: { x: item.x + item.width + 80, y: handle.y },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([], { x: 0, y: 0, width: 1200, height: 600 }),
      shiftConstrain: false,
      scaleContents: false,
    });

    expect(result.item.x).toBeCloseTo(440, 0);
    expect(result.item.width).toBeCloseTo(80, 0);
    expect(result.item.x + result.item.width).toBeCloseTo(520, 0);
  });

  it('snaps only the dragged edge during top-center resize', () => {
    const sibling = createRectangleItem({
      x: 320,
      y: 188,
      width: 200,
      height: 120,
    });
    const item = createRectangleItem({
      x: 600,
      y: 184,
      width: 200,
      height: 120,
    });
    const handle = getShapeHandlePoints(item)['top-center'];

    const result = solveResizeSession({
      item,
      handle: 'top-center',
      pointer: { x: handle.x, y: 190 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([sibling], { x: 0, y: 0, width: 1200, height: 600 }),
      shiftConstrain: false,
      scaleContents: false,
    });

    expect(result.item.y).toBe(188);
    expect(result.item.y + result.item.height).toBe(304);
  });

  it('preserves image aspect ratio on bottom-right resize', () => {
    const item = createImageItem({
      src: 'data:image/png;base64,abc',
      mimeType: 'image/png',
      originalWidth: 800,
      originalHeight: 400,
      x: 200,
      y: 120,
      width: 320,
      height: 160,
    });
    const handle = getShapeHandlePoints(item)['bottom-right'];
    const result = solveResizeSession({
      item,
      handle: 'bottom-right',
      pointer: { x: handle.x + 120, y: handle.y + 20 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([], { x: 0, y: 0, width: 1200, height: 600 }),
      shiftConstrain: false,
      scaleContents: false,
    });

    expect(result.item.width / result.item.height).toBeCloseTo(2, 5);
    expect(result.item.width).toBeGreaterThan(item.width);
  });

  it('scales image source transforms with the resized frame', () => {
    const item = createImageItem({
      src: 'data:image/png;base64,abc',
      mimeType: 'image/png',
      originalWidth: 160,
      originalHeight: 90,
      x: 200,
      y: 120,
      width: 160,
      height: 90,
    });
    item.crop = {
      x: 20,
      y: 10,
      width: 100,
      height: 60,
    };
    item.sourceTransform = {
      x: -32,
      y: -15,
      width: 256,
      height: 135,
      rotation: 0,
    };
    const handle = getShapeHandlePoints(item)['bottom-right'];
    const result = solveResizeSession({
      item,
      handle: 'bottom-right',
      pointer: { x: handle.x + 80, y: handle.y + 30 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([], { x: 0, y: 0, width: 1200, height: 600 }),
      shiftConstrain: false,
      scaleContents: false,
    });

    if (result.item.kind !== 'image') {
      throw new Error('Expected image resize result.');
    }

    const scaleX = result.item.width / item.width;
    const scaleY = result.item.height / item.height;
    expect(result.item.sourceTransform.x).toBeCloseTo(item.sourceTransform.x * scaleX, 5);
    expect(result.item.sourceTransform.y).toBeCloseTo(item.sourceTransform.y * scaleY, 5);
    expect(result.item.sourceTransform.width).toBeCloseTo(item.sourceTransform.width * scaleX, 5);
    expect(result.item.sourceTransform.height).toBeCloseTo(item.sourceTransform.height * scaleY, 5);
  });

  it('grows text height when a live resize narrows the text box', () => {
    const item = createTextItem({
      x: 200,
      y: 120,
      width: 320,
      height: 96,
      text: 'One two three four five six seven eight nine ten eleven twelve.',
    });
    const handle = getShapeHandlePoints(item)['middle-right'];
    const result = solveResizeSession({
      item,
      handle: 'middle-right',
      pointer: { x: handle.x - 120, y: handle.y },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([], { x: 0, y: 0, width: 1200, height: 600 }),
      shiftConstrain: false,
      scaleContents: false,
    });

    expect(result.item.width).toBeCloseTo(200, 0);
    expect(result.item.height).toBeGreaterThan(item.height);
    // A side handle moves neither the top nor the bottom: the box grows down.
    expect(result.item.y).toBe(120);
  });

  describe('text box held at its text height', () => {
    const stage = { x: 0, y: 0, width: 1200, height: 600 };
    const noOffset = { x: 0, y: 0 };

    /** A text item whose box is exactly as tall as its text. */
    function fittedText(text: string, overrides: Partial<TextCanvasItem> = {}) {
      // Measured on the test setup's canvas, whatever height the box had.
      const base = createTextItem({ x: 200, y: 120, width: 320, text, ...overrides });
      return { ...base, height: measureWordWrappedTextHeight(base, base.width) };
    }

    it('keeps the bottom edge fixed when the top handle is dragged down into the text', () => {
      const item = fittedText('Hello world');
      const bottom = item.y + item.height;
      const handle = getShapeHandlePoints(item)['top-center'];

      for (const dragDown of [10, 30, item.height - 1, item.height + 10]) {
        const result = solveResizeSession({
          item,
          handle: 'top-center',
          pointer: { x: handle.x, y: handle.y + dragDown },
          pointerOffset: noOffset,
          snap: null,
          shiftConstrain: false,
          scaleContents: false,
        });

        // The box stays as tall as its text and does not slide down with the
        // pointer, also just after the pointer has crossed the bottom edge.
        expect(result.item.height, `dragged ${dragDown}`).toBeCloseTo(item.height, 5);
        expect(result.item.y + result.item.height, `dragged ${dragDown}`).toBeCloseTo(bottom, 5);
      }
    });

    it('flips below the bottom edge once the pointer is a text height past it', () => {
      const item = fittedText('Hello world');
      const bottom = item.y + item.height;
      const handle = getShapeHandlePoints(item)['top-center'];
      const result = solveResizeSession({
        item,
        handle: 'top-center',
        pointer: { x: handle.x, y: bottom + item.height + 40 },
        pointerOffset: noOffset,
        snap: null,
        shiftConstrain: false,
        scaleContents: false,
      });

      expect(result.item.y).toBeCloseTo(bottom, 5);
      expect(result.item.height).toBeCloseTo(item.height + 40, 5);
    });

    it('grows upward when a top corner narrows the box and the text wraps taller', () => {
      const item = fittedText('Hello world this wraps onto more lines when narrow');
      const bottom = item.y + item.height;
      const right = item.x + item.width;
      const handle = getShapeHandlePoints(item)['top-left'];
      const result = solveResizeSession({
        item,
        handle: 'top-left',
        pointer: { x: handle.x + 200, y: handle.y },
        pointerOffset: noOffset,
        snap: null,
        shiftConstrain: false,
        scaleContents: false,
      });

      expect(result.item.width).toBeCloseTo(120, 5);
      expect(result.item.height).toBeGreaterThan(item.height);
      expect(result.item.x + result.item.width).toBeCloseTo(right, 5);
      expect(result.item.y + result.item.height).toBeCloseTo(bottom, 5);
    });

    it('keeps the top edge fixed when the bottom handle is dragged up past it', () => {
      const item = fittedText('Hello world');
      const handle = getShapeHandlePoints(item)['bottom-center'];
      const result = solveResizeSession({
        item,
        handle: 'bottom-center',
        pointer: { x: handle.x, y: item.y - 10 },
        pointerOffset: noOffset,
        snap: null,
        shiftConstrain: false,
        scaleContents: false,
      });

      expect(result.item.y).toBeCloseTo(item.y, 5);
      expect(result.item.height).toBeCloseTo(item.height, 5);
    });

    it('keeps the bottom edge of a rotated text box fixed on the stage', () => {
      const item = fittedText('Hello world', { rotation: 30 });
      const origin = { x: item.x, y: item.y };
      const bottomLeft = localToStage({ x: 0, y: item.height }, origin, 30);
      const pointer = localToStage({ x: item.width / 2, y: 25 }, origin, 30);
      const result = solveResizeSession({ item, handle: 'top-center', pointer, pointerOffset: noOffset, snap: null, shiftConstrain: false, scaleContents: false });

      const resultBottomLeft = localToStage(
        { x: 0, y: result.item.height },
        { x: result.item.x, y: result.item.y },
        30
      );
      expect(result.item.height).toBeCloseTo(item.height, 5);
      expect(resultBottomLeft.x).toBeCloseTo(bottomLeft.x, 5);
      expect(resultBottomLeft.y).toBeCloseTo(bottomLeft.y, 5);
    });

    it('shows no guide for a dragged edge that the text height holds back', () => {
      // The dragged top edge would land 2 px from the sibling's top edge and
      // snap to it, but the text keeps the top edge where it was.
      const item = fittedText('Hello world');
      const sibling = createRectangleItem({ x: 700, y: item.y + 32, width: 100, height: 300 });
      const handle = getShapeHandlePoints(item)['top-center'];
      const held = solveResizeSession({
        item,
        handle: 'top-center',
        pointer: { x: handle.x, y: handle.y + 30 },
        pointerOffset: noOffset,
        snap: snapAmong([sibling], stage),
        shiftConstrain: false,
        scaleContents: false,
      });

      expect(held.item.y).toBeCloseTo(item.y, 5);
      expect(held.guides).toEqual([]);

      // A box with room to shrink does snap, and shows the guide.
      const tall = { ...item, height: 200 };
      const free = solveResizeSession({
        item: tall,
        handle: 'top-center',
        pointer: { x: handle.x, y: handle.y + 30 },
        pointerOffset: noOffset,
        snap: snapAmong([sibling], stage),
        shiftConstrain: false,
        scaleContents: false,
      });

      expect(free.item.y).toBeCloseTo(item.y + 32, 5);
      expect(free.guides).toEqual([{ orientation: 'horizontal', position: item.y + 32 }]);
    });
  });

  it('keeps the center stable while rotating', () => {
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 240,
      height: 120,
    });
    const center = {
      x: item.x + item.width / 2,
      y: item.y + item.height / 2,
    };
    const startPointer = { x: center.x, y: center.y - 100 };
    const currentPointer = { x: center.x + 100, y: center.y };
    const result = solveRotateSession(item, startPointer, currentPointer);
    const rotatedCenter = rotateVector(
      { x: result.item.width / 2, y: result.item.height / 2 },
      result.item.rotation
    );

    expect(result.item.rotation).toBeCloseTo(90, 0);
    expect(result.item.x + rotatedCenter.x).toBeCloseTo(center.x, 0);
    expect(result.item.y + rotatedCenter.y).toBeCloseTo(center.y, 0);
  });

  it('updates only the dragged line endpoint', () => {
    const item = createLineItem({
      vertices: [{ x: 160, y: 160 }, { x: 400, y: 184 }],
    });
    // A line's start is vertex 0 of its open polygon.
    const result = solvePolygonVertexSession({
      item,
      vertexIndex: 0,
      pointer: { x: 240, y: 200 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([], { x: 0, y: 0, width: 1200, height: 600 }),
    });

    const line = result.item as PolygonCanvasItem;

    expect(line.vertices).toEqual([
      { x: 240, y: 200 },
      { x: 400, y: 184 },
    ]);
    expect(line).toMatchObject({ x: 240, y: 184, width: 160, height: 16, closed: false });
  });

  it('snaps dragged rectangles against sibling guides during drag', () => {
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 240,
      height: 120,
    });
    const sibling = createRectangleItem({
      x: 480,
      y: 120,
      width: 240,
      height: 120,
    });
    const result = solveDragSession({
      item,
      pointerStart: { x: 300, y: 180 },
      pointer: { x: 584, y: 180 },
      snap: snapAmong([sibling], { x: 0, y: 0, width: 1200, height: 600 }),
    });

    expect(result.item.x).toBeCloseTo(480, 0);
    expect(result.guides).toEqual(
      expect.arrayContaining([{ orientation: 'vertical', position: 480 }])
    );
  });

  it('builds outlines for rotated shapes and handle rects for line endpoints', () => {
    const rectangle = createRectangleItem({
      x: 100,
      y: 120,
      width: 80,
      height: 40,
      rotation: 90,
    });
    const line = createLineItem({
      vertices: [{ x: 20, y: 30 }, { x: 120, y: 90 }],
    });

    const outline = getSelectionOutlinePoints(rectangle);
    // A line's endpoint handles are the vertex handles of its open polygon.
    const lineRects = getPolygonVertexHandleRects(line);

    expect(outline).toHaveLength(8);
    expect(lineRects).toHaveLength(2);
    expect(lineRects[0]).toMatchObject({ x: 12, y: 22, width: 16, height: 16 });
    expect(lineRects[1]).toMatchObject({ x: 112, y: 82, width: 16, height: 16 });
  });

  it('disables resize snapping for rotated items even when siblings are close', () => {
    const sibling = createRectangleItem({
      x: 320,
      y: 188,
      width: 200,
      height: 120,
    });
    const item = createRectangleItem({
      x: 600,
      y: 184,
      width: 200,
      height: 120,
      rotation: 15,
    });
    const handle = getShapeHandlePoints(item)['top-center'];

    const result = solveResizeSession({
      item,
      handle: 'top-center',
      pointer: { x: handle.x, y: 190 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([sibling], { x: 0, y: 0, width: 1200, height: 600 }),
      shiftConstrain: false,
      scaleContents: false,
    });

    expect(result.guides).toEqual([]);
  });

  it('snaps rotate sessions to 22.5-degree increments when absolute snapping is enabled', () => {
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 240,
      height: 120,
      rotation: 8,
    });
    const center = {
      x: item.x + item.width / 2,
      y: item.y + item.height / 2,
    };

    const result = solveRotateSession(
      item,
      { x: center.x, y: center.y - 100 },
      { x: center.x + 100, y: center.y - 20 },
      true
    );

    expect(result.item.rotation % 22.5).toBeCloseTo(0, 5);
  });

  it('snaps line handle drags to the anchor axes when close enough', () => {
    const item = createLineItem({
      vertices: [{ x: 100, y: 120 }, { x: 240, y: 260 }],
    });

    const result = solvePolygonVertexSession({
      item,
      vertexIndex: 1,
      pointer: { x: 104, y: 126 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([], { x: 0, y: 0, width: 1200, height: 600 }),
    });

    expect(result.item).toMatchObject({
      vertices: [
        { x: 100, y: 120 },
        { x: 100, y: 120 },
      ],
    });
    expect(result.guides).toEqual(
      expect.arrayContaining([
        { orientation: 'vertical', position: 100 },
        { orientation: 'horizontal', position: 120 },
      ])
    );
  });

  it('snaps dragged rectangles at wider range when given a larger threshold', () => {
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 240,
      height: 120,
    });
    const sibling = createRectangleItem({
      x: 480,
      y: 120,
      width: 240,
      height: 120,
    });
    // 12px away from sibling edge — too far for default threshold (8), but within 16
    const result = solveDragSession({
      item,
      pointerStart: { x: 300, y: 180 },
      pointer: { x: 588, y: 180 },
      snap: snapAmong([sibling], { x: 0, y: 0, width: 1200, height: 600 }, 16),
    });

    expect(result.item.x).toBeCloseTo(480, 0);
    expect(result.guides).toEqual(
      expect.arrayContaining([{ orientation: 'vertical', position: 480 }])
    );
  });

  it('snaps line handle to anchor axis at wider range when given a larger threshold', () => {
    const item = createLineItem({
      vertices: [{ x: 100, y: 120 }, { x: 240, y: 260 }],
    });
    // 12px away from anchor Y — too far for default threshold (8), but within 16
    const result = solvePolygonVertexSession({
      item,
      vertexIndex: 1,
      pointer: { x: 200, y: 132 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([], { x: 0, y: 0, width: 1200, height: 600 }, 16),
    });

    expect(result.item).toMatchObject({
      vertices: [
        { x: 100, y: 120 },
        { x: 200, y: 120 },
      ],
    });
    expect(result.guides).toEqual(
      expect.arrayContaining([
        { orientation: 'horizontal', position: 120 },
      ])
    );
  });

  it('snaps resize edges for a 90-degree rotated item', () => {
    // 200x100 rect at (300, 200) rotated 90°. At 90°, the local right edge
    // maps to stage horizontal (bottom of AABB at y = origin.y + width = 400).
    // Place sibling with top edge at y=400 so the right handle snaps to it.
    const item = createRectangleItem({ x: 300, y: 200, width: 200, height: 100, rotation: 90 });
    const sibling = createRectangleItem({ x: 480, y: 400, width: 200, height: 100 });
    const stageRect = { x: 0, y: 0, width: 1024, height: 1024 };

    // Pointer: at 90°, stageToLocal({300, 404}, {300,200}, 90) → local {204, 0}.
    // middle-right sets rawEdges.right = 204. Stage value = 200 + 204 = 404.
    // Sibling top is at 400 → 4px away → within threshold 8 → snaps.
    const result = solveResizeSession({
      item,
      handle: 'middle-right',
      pointer: { x: 300, y: 404 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([sibling], stageRect),
      shiftConstrain: false,
      scaleContents: false,
    });

    expect(result.guides.length).toBeGreaterThan(0);
    expect(result.guides[0].orientation).toBe('horizontal');
    expect(result.guides[0].position).toBe(400);
  });

  it('does not snap resize edges for a 45-degree rotated item', () => {
    const item = createRectangleItem({ x: 300, y: 200, width: 200, height: 100, rotation: 45 });
    const sibling = createRectangleItem({ x: 480, y: 200, width: 200, height: 100 });
    const stageRect = { x: 0, y: 0, width: 1024, height: 1024 };

    const result = solveResizeSession({
      item,
      handle: 'middle-right',
      pointer: { x: 500, y: 350 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([sibling], stageRect),
      shiftConstrain: false,
      scaleContents: false,
    });

    expect(result.guides).toEqual([]);
  });

  it('preserves aspect ratio on shift+corner resize of rectangle', () => {
    const item = createRectangleItem({
      x: 100,
      y: 100,
      width: 200,
      height: 100,
    });
    const handle = getShapeHandlePoints(item)['bottom-right'];
    const result = solveResizeSession({
      item,
      handle: 'bottom-right',
      pointer: { x: handle.x + 120, y: handle.y + 20 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([], { x: 0, y: 0, width: 1200, height: 600 }),
      shiftConstrain: true,
      scaleContents: false,
    });

    expect(result.item.width / result.item.height).toBeCloseTo(2, 5);
    expect(result.item.width).toBeGreaterThan(item.width);
  });

  it('does not constrain on shift+edge resize', () => {
    const item = createRectangleItem({
      x: 100,
      y: 100,
      width: 200,
      height: 100,
    });
    const handle = getShapeHandlePoints(item)['middle-right'];
    const result = solveResizeSession({
      item,
      handle: 'middle-right',
      pointer: { x: handle.x + 80, y: handle.y },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([], { x: 0, y: 0, width: 1200, height: 600 }),
      shiftConstrain: true,
      scaleContents: false,
    });

    // Edge handle: width changes freely, height stays the same
    expect(result.item.width).toBeCloseTo(280, 0);
    expect(result.item.height).toBeCloseTo(100, 0);
  });

  it('shift+resize on preserveAspectRatio image gives same result as without shift', () => {
    const item = createImageItem({
      src: 'data:image/png;base64,abc',
      x: 100,
      y: 100,
      width: 200,
      height: 100,
      originalWidth: 200,
      originalHeight: 100,
      mimeType: 'image/png',
    });
    const handle = getShapeHandlePoints(item)['bottom-right'];
    const withoutShift = solveResizeSession({
      item,
      handle: 'bottom-right',
      pointer: { x: handle.x + 120, y: handle.y + 20 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([], { x: 0, y: 0, width: 1200, height: 600 }),
      shiftConstrain: false,
      scaleContents: false,
    });
    const withShift = solveResizeSession({
      item,
      handle: 'bottom-right',
      pointer: { x: handle.x + 120, y: handle.y + 20 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([], { x: 0, y: 0, width: 1200, height: 600 }),
      shiftConstrain: true,
      scaleContents: false,
    });

    expect(withShift.item.width).toBeCloseTo(withoutShift.item.width, 5);
    expect(withShift.item.height).toBeCloseTo(withoutShift.item.height, 5);
  });

  it('keeps the aspect ratio locked when a proportional corner resize snaps its vertical edge', () => {
    // 2:1 rect. Drag the bottom-right corner proportionally so the moving corner
    // lands at stage (400, 250): right edge x=400, bottom edge y=250. A sibling's
    // left edge sits at x=404 (4px from the right edge → snaps), while nothing is
    // within tolerance of the bottom edge. Snapping only the right edge must scale
    // the height too, or the locked ratio breaks across the snap band.
    const item = createRectangleItem({ x: 100, y: 100, width: 200, height: 100 });
    const sibling = createRectangleItem({ x: 404, y: 500, width: 100, height: 50 });
    const result = solveResizeSession({
      item,
      handle: 'bottom-right',
      pointer: { x: 400, y: 250 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([sibling], { x: 0, y: 0, width: 1200, height: 600 }),
      shiftConstrain: true,
      scaleContents: false,
    });

    // Right edge snapped 400 → 404 (width 300 → 304) and height scaled to match.
    expect(result.item.width).toBeCloseTo(304, 3);
    expect(result.item.height).toBeCloseTo(152, 3);
    expect(result.item.width / result.item.height).toBeCloseTo(2, 5);
    expect(result.item.x).toBeCloseTo(100, 3);
    expect(result.item.y).toBeCloseTo(100, 3);
    expect(result.guides).toEqual(
      expect.arrayContaining([{ orientation: 'vertical', position: 404 }])
    );
  });

  it('keeps the aspect ratio locked when a proportional corner resize snaps its horizontal edge', () => {
    // Same 2:1 rect, dragged so the bottom-right corner lands at stage (700, 400).
    // A sibling's top edge sits at y=404 (4px from the bottom edge → snaps) while
    // the right edge (x=700) is out of range of every vertical guide. Snapping the
    // bottom edge must scale the width proportionally.
    const item = createRectangleItem({ x: 100, y: 100, width: 200, height: 100 });
    const sibling = createRectangleItem({ x: 50, y: 404, width: 60, height: 40 });
    const result = solveResizeSession({
      item,
      handle: 'bottom-right',
      pointer: { x: 700, y: 400 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([sibling], { x: 0, y: 0, width: 1200, height: 600 }),
      shiftConstrain: true,
      scaleContents: false,
    });

    // Bottom edge snapped 400 → 404 (height 300 → 304) and width scaled to match.
    expect(result.item.height).toBeCloseTo(304, 3);
    expect(result.item.width).toBeCloseTo(608, 3);
    expect(result.item.width / result.item.height).toBeCloseTo(2, 5);
    expect(result.item.x).toBeCloseTo(100, 3);
    expect(result.item.y).toBeCloseTo(100, 3);
    expect(result.guides).toEqual(
      expect.arrayContaining([{ orientation: 'horizontal', position: 404 }])
    );
  });

  describe('side handles of an image that preserves its aspect ratio', () => {
    const stage = { x: 0, y: 0, width: 1200, height: 600 };
    const noOffset = { x: 0, y: 0 };

    function lockedImage(overrides: Partial<ImageCanvasItem> = {}): ImageCanvasItem {
      return {
        ...createImageItem({
          src: 'data:image/png;base64,abc',
          mimeType: 'image/png',
          originalWidth: 200,
          originalHeight: 100,
          x: 300,
          y: 200,
          width: 200,
          height: 100,
        }),
        ...overrides,
      };
    }

    it('scales the other axis about the middle of the fixed edge', () => {
      const item = lockedImage();
      const points = getShapeHandlePoints(item);
      const cases = [
        // handle, pointer delta, expected box
        ['middle-right', { x: 80, y: 0 }, { x: 300, y: 180, width: 280, height: 140 }],
        ['middle-left', { x: -80, y: 0 }, { x: 220, y: 180, width: 280, height: 140 }],
        ['bottom-center', { x: 0, y: 40 }, { x: 260, y: 200, width: 280, height: 140 }],
        ['top-center', { x: 0, y: 50 }, { x: 350, y: 250, width: 100, height: 50 }],
      ] as const;

      for (const [handle, delta, expected] of cases) {
        const result = solveResizeSession({
          item,
          handle,
          pointer: { x: points[handle].x + delta.x, y: points[handle].y + delta.y },
          pointerOffset: noOffset,
          snap: null,
          shiftConstrain: false,
          scaleContents: false,
        });

        expect(result.item.x, handle).toBeCloseTo(expected.x, 5);
        expect(result.item.y, handle).toBeCloseTo(expected.y, 5);
        expect(result.item.width, handle).toBeCloseTo(expected.width, 5);
        expect(result.item.height, handle).toBeCloseTo(expected.height, 5);
      }
    });

    it('scales the picture inside the frame by one factor', () => {
      const item = lockedImage();
      const handle = getShapeHandlePoints(item)['middle-right'];
      const result = solveResizeSession({
        item,
        handle: 'middle-right',
        pointer: { x: handle.x + 80, y: handle.y },
        pointerOffset: noOffset,
        snap: null,
        shiftConstrain: false,
        scaleContents: false,
      });

      if (result.item.kind !== 'image') {
        throw new Error('Expected image resize result.');
      }
      expect(result.item.sourceTransform.width).toBeCloseTo(item.sourceTransform.width * 1.4, 5);
      expect(result.item.sourceTransform.height).toBeCloseTo(item.sourceTransform.height * 1.4, 5);
    });

    it('keeps the proportions when the dragged edge snaps', () => {
      // The right edge is dragged to x=577, 3 px short of the sibling at 580.
      const item = lockedImage();
      const sibling = createRectangleItem({ x: 580, y: 500, width: 100, height: 50 });
      const handle = getShapeHandlePoints(item)['middle-right'];
      const result = solveResizeSession({
        item,
        handle: 'middle-right',
        pointer: { x: 577, y: handle.y },
        pointerOffset: noOffset,
        snap: snapAmong([sibling], stage),
        shiftConstrain: false,
        scaleContents: false,
      });

      expect(result.item.width).toBeCloseTo(280, 5);
      expect(result.item.height).toBeCloseTo(140, 5);
      expect(result.guides).toEqual([{ orientation: 'vertical', position: 580 }]);
    });

    it('keeps the proportions when the handle is dragged past the fixed edge', () => {
      const item = lockedImage();
      const handle = getShapeHandlePoints(item)['middle-right'];
      const result = solveResizeSession({
        item,
        handle: 'middle-right',
        pointer: { x: item.x - 60, y: handle.y },
        pointerOffset: noOffset,
        snap: null,
        shiftConstrain: false,
        scaleContents: false,
      });

      expect(result.item.x).toBeCloseTo(240, 5);
      expect(result.item.width).toBeCloseTo(60, 5);
      expect(result.item.height).toBeCloseTo(30, 5);
      expect(result.item.y + result.item.height / 2).toBeCloseTo(250, 5);
    });

    it('keeps the middle of the fixed edge of a rotated image in place', () => {
      const item = lockedImage({ rotation: 30 });
      const origin = { x: item.x, y: item.y };
      const fixedMiddle = localToStage({ x: 0, y: 50 }, origin, 30);
      const pointer = localToStage({ x: 280, y: 50 }, origin, 30);
      const result = solveResizeSession({ item, handle: 'middle-right', pointer, pointerOffset: noOffset, snap: null, shiftConstrain: false, scaleContents: false });

      const resultFixedMiddle = localToStage(
        { x: 0, y: result.item.height / 2 },
        { x: result.item.x, y: result.item.y },
        30
      );
      expect(result.item.width).toBeCloseTo(280, 5);
      expect(result.item.height).toBeCloseTo(140, 5);
      expect(resultFixedMiddle.x).toBeCloseTo(fixedMiddle.x, 5);
      expect(resultFixedMiddle.y).toBeCloseTo(fixedMiddle.y, 5);
    });

    it('leaves the side handles free once the image stops preserving its aspect ratio', () => {
      const item = lockedImage({ preserveAspectRatio: false });
      const handle = getShapeHandlePoints(item)['middle-right'];
      const result = solveResizeSession({
        item,
        handle: 'middle-right',
        pointer: { x: handle.x + 80, y: handle.y },
        pointerOffset: noOffset,
        snap: null,
        shiftConstrain: false,
        scaleContents: false,
      });

      expect(result.item.width).toBeCloseTo(280, 5);
      expect(result.item.height).toBeCloseTo(100, 5);
      expect(result.item.y).toBeCloseTo(200, 5);
    });
  });

  describe('proportional corner resize dragged past the opposite corner', () => {
    const stage = { x: 0, y: 0, width: 1200, height: 600 };

    it('flips a Shift-constrained box to the pointer side of the fixed corner', () => {
      // 2:1 rect at (100,100). The bottom-right handle is dragged up and left
      // past the fixed top-left corner to (50,50): the box has to lie up and
      // left of (100,100), the way the unconstrained resize does.
      const item = createRectangleItem({ x: 100, y: 100, width: 200, height: 100 });
      const result = solveResizeSession({
        item,
        handle: 'bottom-right',
        pointer: { x: 50, y: 50 },
        pointerOffset: { x: 0, y: 0 },
        snap: null,
        shiftConstrain: true,
        scaleContents: false,
      });

      // The taller-than-2:1 drag is sized from its height (50), so 100x50.
      expect(result.item.width).toBeCloseTo(100, 5);
      expect(result.item.height).toBeCloseTo(50, 5);
      expect(result.item.x + result.item.width).toBeCloseTo(100, 5);
      expect(result.item.y + result.item.height).toBeCloseTo(100, 5);
    });

    it('flips an image that preserves its aspect ratio, with no modifier', () => {
      const item = createImageItem({
        src: 'data:image/png;base64,abc',
        mimeType: 'image/png',
        originalWidth: 200,
        originalHeight: 100,
        x: 100,
        y: 100,
        width: 200,
        height: 100,
      });
      const result = solveResizeSession({ item, handle: 'bottom-right', pointer: { x: 50, y: 50 }, pointerOffset: { x: 0, y: 0 }, snap: null, shiftConstrain: false, scaleContents: false });

      expect(result.item.width / result.item.height).toBeCloseTo(2, 5);
      expect(result.item.x + result.item.width).toBeCloseTo(100, 5);
      expect(result.item.y + result.item.height).toBeCloseTo(100, 5);
    });

    it('flips on one axis only when the pointer crosses just one fixed edge', () => {
      // Pointer left of the fixed left edge but still below the fixed top edge.
      const item = createRectangleItem({ x: 100, y: 100, width: 200, height: 100 });
      const result = solveResizeSession({
        item,
        handle: 'bottom-right',
        pointer: { x: 40, y: 120 },
        pointerOffset: { x: 0, y: 0 },
        snap: null,
        shiftConstrain: true,
        scaleContents: false,
      });

      expect(result.item.width).toBeCloseTo(60, 5);
      expect(result.item.height).toBeCloseTo(30, 5);
      expect(result.item.x + result.item.width).toBeCloseTo(100, 5);
      expect(result.item.y).toBeCloseTo(100, 5);
    });

    it('flips from every corner handle', () => {
      const item = createRectangleItem({ x: 300, y: 200, width: 200, height: 100 });
      const cases = [
        // handle, pointer, the fixed corner, the corner of the result it must be
        ['top-left', { x: 560, y: 330 }, { x: 500, y: 300 }, 'top-left'],
        ['top-right', { x: 240, y: 330 }, { x: 300, y: 300 }, 'top-right'],
        ['bottom-left', { x: 560, y: 170 }, { x: 500, y: 200 }, 'bottom-left'],
        ['bottom-right', { x: 240, y: 170 }, { x: 300, y: 200 }, 'bottom-right'],
      ] as const;

      for (const [handle, pointer, fixed, fixedIs] of cases) {
        const result = solveResizeSession({
          item,
          handle,
          pointer,
          pointerOffset: { x: 0, y: 0 },
          snap: null,
          shiftConstrain: true,
          scaleContents: false,
        });
        const box = result.item;
        const fixedCorner = {
          x: fixedIs.includes('left') ? box.x : box.x + box.width,
          y: fixedIs.startsWith('top') ? box.y : box.y + box.height,
        };

        expect(box.width, handle).toBeCloseTo(60, 5);
        expect(box.height, handle).toBeCloseTo(30, 5);
        expect(fixedCorner.x, handle).toBeCloseTo(fixed.x, 5);
        expect(fixedCorner.y, handle).toBeCloseTo(fixed.y, 5);
      }
    });

    it('flips a rotated box along its own axes and keeps the fixed corner in place', () => {
      // Rotated 90 degrees about its origin (300,200): local +x points down the
      // stage and local +y points left. The pointer sits at local (-60,-40),
      // past the fixed top-left corner on both local axes.
      const item = createRectangleItem({ x: 300, y: 200, width: 200, height: 100, rotation: 90 });
      const pointer = localToStage({ x: -60, y: -40 }, { x: 300, y: 200 }, 90);
      const result = solveResizeSession({
        item,
        handle: 'bottom-right',
        pointer,
        pointerOffset: { x: 0, y: 0 },
        snap: null,
        shiftConstrain: true,
        scaleContents: false,
      });

      // Sized from the taller local span (40), so 80x40, with its far corner
      // (local bottom-right of the new box) on the fixed corner (300,200).
      expect(result.item.width).toBeCloseTo(80, 5);
      expect(result.item.height).toBeCloseTo(40, 5);
      const farCorner = localToStage(
        { x: result.item.width, y: result.item.height },
        { x: result.item.x, y: result.item.y },
        90
      );
      expect(farCorner.x).toBeCloseTo(300, 5);
      expect(farCorner.y).toBeCloseTo(200, 5);
    });

    it('still snaps the flipped box proportionally about the fixed corner', () => {
      // The flipped 2:1 box would end with its left edge at x=40; a sibling's
      // right edge at x=44 is in range, so the box scales to reach it.
      const item = createRectangleItem({ x: 100, y: 100, width: 200, height: 100 });
      const sibling = createRectangleItem({ x: 4, y: 500, width: 40, height: 40 });
      const result = solveResizeSession({
        item,
        handle: 'bottom-right',
        pointer: { x: 40, y: 80 },
        pointerOffset: { x: 0, y: 0 },
        snap: snapAmong([sibling], stage),
        shiftConstrain: true,
        scaleContents: false,
      });

      expect(result.item.x).toBeCloseTo(44, 3);
      expect(result.item.width).toBeCloseTo(56, 3);
      expect(result.item.height).toBeCloseTo(28, 3);
      expect(result.item.x + result.item.width).toBeCloseTo(100, 3);
      expect(result.item.y + result.item.height).toBeCloseTo(100, 3);
      expect(result.guides).toEqual([{ orientation: 'vertical', position: 44 }]);
    });
  });

  it('identifies the supported creation tools explicitly', () => {
    expect(isCreateTool('text')).toBe(true);
    expect(isCreateTool('rectangle')).toBe(true);
    expect(isCreateTool('ellipse')).toBe(true);
    expect(isCreateTool('ngon')).toBe(true);
    expect(isCreateTool('line')).toBe(true);
    expect(isCreateTool('select')).toBe(false);
    expect(isCreateTool('pan')).toBe(false);
    expect(isCreateTool('zoom')).toBe(false);
  });

  it('creates an ngon with default sides when dragged out', () => {
    const item = buildCreatedItem('ngon', { x: 100, y: 100 }, { x: 300, y: 250 });

    expect(item).toMatchObject({
      kind: 'ngon',
      x: 100,
      y: 100,
      width: 200,
      height: 150,
      sides: 6,
    });
  });

  it('creates a centered default ngon for click-without-drag', () => {
    const item = buildCreatedItem('ngon', { x: 400, y: 240 }, { x: 401, y: 241 });

    expect(item.kind).toBe('ngon');
    expect(item.x + item.width / 2).toBeCloseTo(400, 0);
    expect(item.y + item.height / 2).toBeCloseTo(240, 0);
  });

  it('generates an ngon preview anchored to the drag origin', () => {
    const item = getCreatePreview('ngon', { x: 200, y: 200 }, { x: 350, y: 300 });

    expect(item).toMatchObject({
      kind: 'ngon',
      x: 200,
      y: 200,
      width: 150,
      height: 100,
    });
  });
});

describe('polygon interactions', () => {
  const stageRect = { x: 0, y: 0, width: 2048, height: 2048 };
  const trianglePolygon = () =>
    createPolygonItem({
      vertices: [
        { x: 200, y: 200 },
        { x: 400, y: 200 },
        { x: 300, y: 400 },
      ],
    });

  it('creates a polygon spanning the drag rect as a 4-vertex ring', () => {
    const item = buildCreatedItem('polygon', { x: 300, y: 350 }, { x: 100, y: 150 });

    expect(item).toMatchObject({ kind: 'polygon', x: 100, y: 150, width: 200, height: 200 });
    if (item.kind !== 'polygon') throw new Error('expected polygon');
    expect(item.vertices).toEqual([
      { x: 100, y: 150 },
      { x: 300, y: 150 },
      { x: 300, y: 350 },
      { x: 100, y: 350 },
    ]);
    expect(item.closed).toBe(true);
    expect(item.curveRadius).toBe(0);
  });

  it('creates a centered default polygon for click-without-drag', () => {
    const item = buildCreatedItem('polygon', { x: 500, y: 420 }, { x: 501, y: 421 });

    expect(item.kind).toBe('polygon');
    expect(item.x + item.width / 2).toBeCloseTo(500, 0);
    expect(item.y + item.height / 2).toBeCloseTo(420, 0);
    if (item.kind !== 'polygon') throw new Error('expected polygon');
    expect(item.vertices[0]).toEqual({ x: item.x, y: item.y });
  });

  it('treats the polygon tool as a create tool', () => {
    expect(isCreateTool('polygon')).toBe(true);
  });

  it('translates every vertex and the derived box in a whole-shape drag', () => {
    const item = trianglePolygon();
    const result = solveDragSession({
      item,
      pointerStart: { x: 0, y: 0 },
      pointer: { x: 50, y: -25 },
      snap: null,
    });

    expect(result.item.kind).toBe('polygon');
    if (result.item.kind !== 'polygon') throw new Error('expected polygon');
    expect(result.item.vertices).toEqual([
      { x: 250, y: 175 },
      { x: 450, y: 175 },
      { x: 350, y: 375 },
    ]);
    expect(result.item).toMatchObject({ x: 250, y: 175, width: 200, height: 200 });
  });

  it('moves a single vertex and re-derives the box in a vertex drag', () => {
    const item = trianglePolygon();
    const result = solvePolygonVertexSession({
      item,
      vertexIndex: 2,
      pointer: { x: 320, y: 500 },
      pointerOffset: { x: 0, y: 0 },
      snap: null,
    });

    if (result.item.kind !== 'polygon') throw new Error('expected polygon');
    expect(result.item.vertices[2]).toEqual({ x: 320, y: 500 });
    expect(result.item).toMatchObject({ x: 200, y: 200, width: 200, height: 300 });
  });

  it('axis-aligns a dragged vertex to its neighbors when snapping', () => {
    const item = trianglePolygon();
    // 3px off the first vertex's y — inside the snap threshold.
    const result = solvePolygonVertexSession({
      item,
      vertexIndex: 2,
      pointer: { x: 320, y: 203 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([], stageRect),
    });

    if (result.item.kind !== 'polygon') throw new Error('expected polygon');
    expect(result.item.vertices[2].y).toBe(200);
    expect(result.guides.some((guide) => guide.orientation === 'horizontal' && guide.position === 200)).toBe(true);
  });

  it('leaves the polygon untouched for an out-of-range vertex index', () => {
    const item = trianglePolygon();
    const result = solvePolygonVertexSession({
      item,
      vertexIndex: 7,
      pointer: { x: 0, y: 0 },
      pointerOffset: { x: 0, y: 0 },
      snap: null,
    });

    expect(result.item).toBe(item);
  });

  it('aligns the end of a bent line to its one neighbor, never wrapping to the other end', () => {
    // Open chain: vertex 2 (the end) neighbors only vertex 1. Its y is within
    // the snap threshold of vertex 0's, which a closed ring would align to.
    const item = createLineItem({
      vertices: [
        { x: 100, y: 100 },
        { x: 300, y: 300 },
        { x: 500, y: 100 },
      ],
    });
    const open = solvePolygonVertexSession({ item, vertexIndex: 2, pointer: { x: 520, y: 104 }, pointerOffset: { x: 0, y: 0 }, snap: snapAmong([], stageRect) });
    expect((open.item as PolygonCanvasItem).vertices[2]).toEqual({ x: 520, y: 104 });
    expect(open.guides).toEqual([]);

    const closed = solvePolygonVertexSession({
      item: { ...item, closed: true },
      vertexIndex: 2,
      pointer: { x: 520, y: 104 },
      pointerOffset: { x: 0, y: 0 },
      snap: snapAmong([], stageRect),
    });
    expect((closed.item as PolygonCanvasItem).vertices[2]).toEqual({ x: 520, y: 100 });

    // It still aligns to the neighbor it does have.
    const toNeighbor = solvePolygonVertexSession({ item, vertexIndex: 2, pointer: { x: 304, y: 180 }, pointerOffset: { x: 0, y: 0 }, snap: snapAmong([], stageRect) });
    expect((toNeighbor.item as PolygonCanvasItem).vertices[2]).toEqual({ x: 300, y: 180 });
  });

  it('drags a line out from its first vertex to its second', () => {
    const created = buildCreatedItem('line', { x: 320, y: 240 }, { x: 120, y: 140 });
    expect(created).toMatchObject({
      kind: 'polygon',
      name: 'Line',
      closed: false,
      vertices: [
        { x: 320, y: 240 },
        { x: 120, y: 140 },
      ],
      x: 120,
      y: 140,
      width: 200,
      height: 100,
    });
    expect(getCreatePreview('line', { x: 320, y: 240 }, { x: 120, y: 140 })).toMatchObject({
      closed: false,
      vertices: [
        { x: 320, y: 240 },
        { x: 120, y: 140 },
      ],
    });
  });

  it('drops a centered default line for click-without-drag', () => {
    const created = buildCreatedItem('line', { x: 300, y: 200 }, { x: 301, y: 200 });
    expect(created).toMatchObject({ kind: 'polygon', closed: false, width: 240, height: 24 });
    if (created.kind !== 'polygon') throw new Error('Expected a line.');
    expect(created.vertices).toEqual([
      { x: 180, y: 188 },
      { x: 420, y: 212 },
    ]);
  });

  it('scales every vertex from the old AABB into the resized box on a box resize', () => {
    const item = trianglePolygon(); // AABB (200,200,200,200)
    const handle = getShapeHandlePoints(item)['bottom-right'];
    const result = solveResizeSession({
      item,
      handle: 'bottom-right',
      pointer: { x: handle.x + 100, y: handle.y + 100 },
      pointerOffset: { x: 0, y: 0 },
      snap: null,
      shiftConstrain: false,
      scaleContents: false,
    });

    if (result.item.kind !== 'polygon') throw new Error('expected polygon');
    // Box grows from 200x200 to 300x300 anchored at (200,200): every vertex
    // scales by 1.5 about that origin.
    expect(result.item.vertices).toEqual([
      { x: 200, y: 200 },
      { x: 500, y: 200 },
      { x: 350, y: 500 },
    ]);
    expect(result.item).toMatchObject({ x: 200, y: 200, width: 300, height: 300 });
    // Polygons never carry rotation — the geometry lives in the vertices.
    expect(result.item.rotation).toBe(0);
  });

  it('spins every vertex around the box center and re-derives the box on a box rotate', () => {
    const item = trianglePolygon(); // AABB center (300,300)
    const center = { x: 300, y: 300 };
    const result = solveRotateSession(
      item,
      { x: center.x, y: center.y - 100 },
      { x: center.x + 100, y: center.y },
    );

    if (result.item.kind !== 'polygon') throw new Error('expected polygon');
    // +90° about (300,300): (x,y) → (cx - (y-cy), cy + (x-cx)).
    expect(result.item.vertices[0].x).toBeCloseTo(400, 5);
    expect(result.item.vertices[0].y).toBeCloseTo(200, 5);
    expect(result.item.vertices[1].x).toBeCloseTo(400, 5);
    expect(result.item.vertices[1].y).toBeCloseTo(400, 5);
    expect(result.item.vertices[2].x).toBeCloseTo(200, 5);
    expect(result.item.vertices[2].y).toBeCloseTo(300, 5);
    // Rotation is baked into the vertices; the item's rotation field stays 0.
    expect(result.item.rotation).toBe(0);
    expect(result.item).toMatchObject({ x: 200, y: 200, width: 200, height: 200 });
  });

  describe('a dragged vertex that snaps lands on the guide it shows', () => {
    const stage = { x: 0, y: 0, width: 2048, height: 2048 };
    // The fixed end is far off, so the neighbour-axis snap never fires.
    const line = createLineItem({ vertices: [{ x: 200, y: 300 }, { x: 900, y: 900 }] });

    it.each([1018, 1020, 1022, 1024, 1027, 1030])(
      'pointer x=%d lands the end on the canvas centre guide',
      (pointerX) => {
        const result = solvePolygonVertexSession({ item: line, vertexIndex: 1, pointer: { x: pointerX, y: 600 }, pointerOffset: { x: 0, y: 0 }, snap: snapAmong([], stage, 8) });
        const vertex = (result.item as PolygonCanvasItem).vertices[1];
        expect(result.guides).toContainEqual({ orientation: 'vertical', position: 1024 });
        expect(vertex.x).toBe(1024);
      },
    );

    it.each([698, 703])('pointer x=%d lands the end on a sibling edge at 700', (pointerX) => {
      const sibling = createRectangleItem({ x: 700, y: 1500, width: 200, height: 100 });
      const result = solvePolygonVertexSession({ item: line, vertexIndex: 1, pointer: { x: pointerX, y: 600 }, pointerOffset: { x: 0, y: 0 }, snap: snapAmong([sibling], stage, 8) });
      const vertex = (result.item as PolygonCanvasItem).vertices[1];
      expect(result.guides).toContainEqual({ orientation: 'vertical', position: 700 });
      expect(vertex.x).toBe(700);
    });
  });
});

// Width % and Height % in the inspector leave an item with a scale other than
// 1: it is drawn width * scaleX by height * scaleY.
describe('gestures on an item with a scale', () => {
  const stage = { x: 0, y: 0, width: 1200, height: 600 };

  it('a drag moves a scaled rectangle and leaves its box and scale alone', () => {
    const item = createRectangleItem({ x: 100, y: 100, width: 100, height: 80, scaleX: 2, scaleY: 0.5 });
    const result = solveDragSession({ item, pointerStart: { x: 150, y: 110 }, pointer: { x: 250, y: 160 }, snap: null });

    expect(result.item).toEqual({ ...item, x: 200, y: 150 });
  });

  it('a drag of no length gives a scaled image back unchanged', () => {
    const item = {
      ...createImageItem({
        x: 100,
        y: 100,
        src: 'data:image/png;base64,AAA',
        mimeType: 'image/png',
        width: 160,
        height: 90,
        originalWidth: 160,
        originalHeight: 90,
      }),
      scaleX: 2,
      sourceTransform: { x: 0, y: 0, width: 320, height: 90, rotation: 0 },
    };
    const result = solveDragSession({ item, pointerStart: { x: 150, y: 110 }, pointer: { x: 150, y: 110 }, snap: null });

    expect(result.item).toEqual(item);
  });

  it('a drag snaps a scaled rectangle by the box it is drawn at', () => {
    const item = createRectangleItem({ x: 100, y: 100, width: 100, height: 80, scaleX: 2 });
    const sibling = createRectangleItem({ x: 500, y: 300, width: 100, height: 100 });
    // Drawn 200 wide: its right edge lands 4 short of the sibling's left edge.
    const result = solveDragSession({ item, pointerStart: { x: 150, y: 110 }, pointer: { x: 346, y: 110 }, snap: snapAmong([sibling], stage) });

    expect(result.item).toMatchObject({ x: 300, width: 100, scaleX: 2 });
  });

  it('a rotation turns a scaled rectangle about its drawn center and keeps its scale', () => {
    const item = createRectangleItem({ x: 100, y: 100, width: 100, height: 100, scaleX: 2 });
    // The drawn box is 200 by 100, so its center is (200, 150).
    const result = solveRotateSession(item, { x: 300, y: 150 }, { x: 200, y: 250 });

    expect(result.item).toMatchObject({ width: 100, height: 100, scaleX: 2, scaleY: 1 });
    expect(result.item.rotation).toBeCloseTo(90, 5);
    expect(result.item.x).toBeCloseTo(250, 5);
    expect(result.item.y).toBeCloseTo(50, 5);
  });
});
