import { describe, expect, it } from 'vitest';

import { createImageItem, createRectangleItem } from '../../document/documentDefaults';
import type { CanvasItem, ImageCanvasItem } from '../../document/documentTypes';

import type { ResizeHandle } from '../../geometry/handles';
import { buildInteractionCommit } from './commit';
import { createGroupResizeSession } from './createSession';
import { resolveInteractionSession } from './resolveSession';
import { type SelectionFrame } from './interactionSession';
import { NO_MODIFIERS, type Modifiers } from './modifiers';
import { buildSnapCandidates } from '../../geometry/snapping';
import { getItemAABB, getItemSelectionPoints } from '../../geometry/itemBounds';
import { rotatePoint } from '../../geometry/transform2d';
import type { Point } from '../../geometry/renderBox';

const canvasBounds = { x: 0, y: 0, width: 4000, height: 4000 };
// The lines a press builds for a gesture among these siblings.
const snapAmong = (siblings: CanvasItem[], stageRect: typeof canvasBounds) =>
  buildSnapCandidates(siblings.map(getItemAABB), stageRect);

// A 160x90 image beside a 100x90 box: a 300x90 frame at (100,100).
const upright: SelectionFrame = { bounds: { x: 100, y: 100, width: 300, height: 90 }, rotation: 0 };

function picture(overrides: Partial<ImageCanvasItem>): ImageCanvasItem {
  return {
    ...createImageItem({
      x: 100,
      y: 100,
      src: 'data:image/png;base64,',
      mimeType: 'image/png',
      originalWidth: 160,
      originalHeight: 90,
    }),
    id: 'picture',
    ...overrides,
  };
}

function selection(imageOverrides: Partial<ImageCanvasItem>): CanvasItem[] {
  return [picture(imageOverrides), createRectangleItem({ id: 'box', x: 300, y: 100, width: 100, height: 90 })];
}

function centreOf(item: CanvasItem): Point {
  const corners = getItemSelectionPoints(item);
  return {
    x: corners.reduce((sum, corner) => sum + corner.x, 0) / corners.length,
    y: corners.reduce((sum, corner) => sum + corner.y, 0) / corners.length,
  };
}

// Presses the handle on its centre, drags it to `pointer` and releases.
// Snapping is off when `siblings` is null; otherwise it snaps to them.
function resizeWith(
  handle: ResizeHandle,
  press: Point,
  pointer: Point,
  selected: CanvasItem[],
  options: {
    frame: SelectionFrame;
    modifiers: Partial<Modifiers>;
    siblings: CanvasItem[] | null;
  },
) {
  const session = createGroupResizeSession(handle, press, {
    selectedItems: selected,
    snap: snapAmong(options.siblings ?? [], canvasBounds),
    activeSelectionFrame: options.frame,
  });
  if (!session) throw new Error('Expected a group resize session.');
  const resolved = resolveInteractionSession(
    session,
    pointer,
    { ...NO_MODIFIERS, ctrl: !options.siblings, ...options.modifiers },
    { zoom: 1 },
  );
  if (resolved.kind !== 'group-resize') throw new Error('Expected a group resize session.');
  const commit = buildInteractionCommit(resolved, { nodes: selected, pointer, canvasBounds, zoom: 1 });
  if (commit.kind !== 'group' || !commit.selectionFrame) throw new Error('Expected a group commit.');
  const image = resolved.previewItems.find((item) => item.id === 'picture');
  const box = resolved.previewItems.find((item) => item.id === 'box');
  if (image?.kind !== 'image' || !box) throw new Error('Expected the picture and the box.');
  return { picture: image, box, frame: commit.selectionFrame, guides: resolved.guides };
}

// {@link resizeWith} in the upright frame, with no modifier and no snapping.
function resizeTo(handle: ResizeHandle, press: Point, pointer: Point, selected: CanvasItem[]) {
  return resizeWith(handle, press, pointer, selected, { frame: upright, modifiers: {}, siblings: null });
}

function expectBox(
  box: { x: number; y: number; width: number; height: number },
  expected: { x: number; y: number; width: number; height: number },
) {
  expect(box.x).toBeCloseTo(expected.x, 6);
  expect(box.y).toBeCloseTo(expected.y, 6);
  expect(box.width).toBeCloseTo(expected.width, 6);
  expect(box.height).toBeCloseTo(expected.height, 6);
}

describe('group resize of a selection that holds an image set to preserve its aspect ratio', () => {
  it('scales the whole selection in proportion when the middle-right handle widens the frame', () => {
    // The frame goes from 300 to 450 wide, so it also goes from 90 to 135
    // tall, evenly above and below the middle of the left edge.
    const { picture: image, box, frame } = resizeTo('middle-right', { x: 400, y: 145 }, { x: 550, y: 145 }, selection({}));

    expectBox(frame.bounds, { x: 100, y: 77.5, width: 450, height: 135 });
    expectBox(image, { x: 100, y: 77.5, width: 240, height: 135 });
    expectBox(box, { x: 400, y: 77.5, width: 150, height: 135 });
  });

  it('scales the whole selection in proportion when the middle-right handle narrows the frame', () => {
    const { picture: image, box, frame } = resizeTo('middle-right', { x: 400, y: 145 }, { x: 250, y: 145 }, selection({}));

    expectBox(frame.bounds, { x: 100, y: 122.5, width: 150, height: 45 });
    expectBox(image, { x: 100, y: 122.5, width: 80, height: 45 });
    expectBox(box, { x: 200, y: 122.5, width: 50, height: 45 });
  });

  it('scales about the middle of the right edge for the middle-left handle', () => {
    // The left edge goes from 100 to 250: half the width, half the height.
    const { picture: image, box, frame } = resizeTo('middle-left', { x: 100, y: 145 }, { x: 250, y: 145 }, selection({}));

    expectBox(frame.bounds, { x: 250, y: 122.5, width: 150, height: 45 });
    expectBox(image, { x: 250, y: 122.5, width: 80, height: 45 });
    expectBox(box, { x: 350, y: 122.5, width: 50, height: 45 });
  });

  it('scales about the middle of the top edge for the bottom-center handle', () => {
    // Twice as tall, so twice as wide, evenly left and right of the middle.
    const { picture: image, box, frame } = resizeTo('bottom-center', { x: 250, y: 190 }, { x: 250, y: 280 }, selection({}));

    expectBox(frame.bounds, { x: -50, y: 100, width: 600, height: 180 });
    expectBox(image, { x: -50, y: 100, width: 320, height: 180 });
    expectBox(box, { x: 350, y: 100, width: 200, height: 180 });
  });

  it('scales about the middle of the bottom edge for the top-center handle', () => {
    // The top edge goes from 100 to 145: half the height, half the width.
    const { picture: image, box, frame } = resizeTo('top-center', { x: 250, y: 100 }, { x: 250, y: 145 }, selection({}));

    expectBox(frame.bounds, { x: 175, y: 145, width: 150, height: 45 });
    expectBox(image, { x: 175, y: 145, width: 80, height: 45 });
    expectBox(box, { x: 275, y: 145, width: 50, height: 45 });
  });

  it('keeps the frame in proportion on a corner dragged without Shift', () => {
    // The pointer asks for 1.5 times the width and twice the height; the
    // frame takes the larger, as it does with Shift.
    const { picture: image, box, frame } = resizeTo('bottom-right', { x: 400, y: 190 }, { x: 550, y: 280 }, selection({}));

    expectBox(frame.bounds, { x: 100, y: 100, width: 600, height: 180 });
    expectBox(image, { x: 100, y: 100, width: 320, height: 180 });
    expectBox(box, { x: 500, y: 100, width: 200, height: 180 });
    // The picture inside the image is scaled by the same factor both ways.
    expect(image.sourceTransform.width).toBeCloseTo(320, 6);
    expect(image.sourceTransform.height).toBeCloseTo(180, 6);
  });

  it('gives the same corner resize with and without Shift', () => {
    const plain = resizeTo('top-left', { x: 100, y: 100 }, { x: 40, y: 70 }, selection({}));
    const shifted = resizeWith('top-left', { x: 100, y: 100 }, { x: 40, y: 70 }, selection({}), {
      frame: upright,
      modifiers: { shift: true },
      siblings: null,
    });

    expectBox(plain.frame.bounds, shifted.frame.bounds);
    expectBox(plain.picture, shifted.picture);
    expect(plain.frame.bounds.width / plain.frame.bounds.height).toBeCloseTo(300 / 90, 6);
  });

  it('keeps the proportions when a side handle is dragged past the opposite edge', () => {
    // The right edge ends up 150 left of the left edge: a 150 wide frame
    // from -50 to 100, half the size.
    const { picture: image, frame } = resizeTo('middle-right', { x: 400, y: 145 }, { x: -50, y: 145 }, selection({}));

    expectBox(frame.bounds, { x: -50, y: 122.5, width: 150, height: 45 });
    expectBox(image, { x: -50, y: 122.5, width: 80, height: 45 });
  });

  it('snaps the dragged edge of a side handle and scales the rest to it', () => {
    // A sibling whose left edge is at 546, 4 px short of the pointer.
    const sibling = createRectangleItem({ id: 'sibling', x: 546, y: 600, width: 50, height: 50 });
    const { picture: image, frame, guides } = resizeWith(
      'middle-right',
      { x: 400, y: 145 },
      { x: 550, y: 145 },
      selection({}),
      { frame: upright, modifiers: {}, siblings: [sibling] },
    );

    expect(guides).toHaveLength(1);
    expect(guides[0]).toMatchObject({ orientation: 'vertical', position: 546 });
    expect(frame.bounds.x).toBeCloseTo(100, 6);
    expect(frame.bounds.width).toBeCloseTo(446, 6);
    expect(frame.bounds.height).toBeCloseTo((446 / 300) * 90, 6);
    expect(frame.bounds.y + frame.bounds.height / 2).toBeCloseTo(145, 6);
    expect(image.width / image.height).toBeCloseTo(160 / 90, 6);
  });

  it('keeps a turned image at its angle and in proportion', () => {
    // A 160x90 image turned 30 degrees about its top-left corner at (200,100),
    // and a box that makes the frame as tall as the image's outline.
    const turned = picture({ x: 200, y: 100, rotation: 30 });
    const corners = getItemSelectionPoints(turned);
    const left = Math.min(...corners.map((corner) => corner.x));
    const bottom = Math.max(...corners.map((corner) => corner.y));
    const frame: SelectionFrame = {
      bounds: { x: left, y: 100, width: 600 - left, height: bottom - 100 },
      rotation: 0,
    };
    const selected = [
      turned,
      createRectangleItem({ id: 'box', x: 500, y: 100, width: 100, height: frame.bounds.height }),
    ];
    const middle = frame.bounds.y + frame.bounds.height / 2;

    // Twice as wide.
    const { picture: image } = resizeWith(
      'middle-right',
      { x: 600, y: middle },
      { x: 600 + frame.bounds.width, y: middle },
      selected,
      { frame, modifiers: {}, siblings: null },
    );

    expect(image.rotation).toBeCloseTo(30, 6);
    expect(image.width).toBeCloseTo(320, 6);
    expect(image.height).toBeCloseTo(180, 6);
    const before = centreOf(turned);
    expect(centreOf(image).x).toBeCloseTo(left + (before.x - left) * 2, 6);
    expect(centreOf(image).y).toBeCloseTo(middle + (before.y - middle) * 2, 6);
  });

  it('does the same inside a rotated frame', () => {
    // The upright selection, turned 30 degrees as a whole about the frame's centre.
    const frameCentre = { x: 250, y: 145 };
    const toStage = (point: Point) => rotatePoint(point, frameCentre, 30);
    const turnedImage = picture({ ...toStage({ x: 100, y: 100 }), rotation: 30 });
    const turnedBox = {
      ...createRectangleItem({ id: 'box', width: 100, height: 90 }),
      ...toStage({ x: 300, y: 100 }),
      rotation: 30,
    };

    // The middle-right handle, 150 further along the frame's own axis.
    const { picture: image, box, frame } = resizeWith(
      'middle-right',
      toStage({ x: 400, y: 145 }),
      toStage({ x: 550, y: 145 }),
      [turnedImage, turnedBox],
      { frame: { bounds: upright.bounds, rotation: 30 }, modifiers: {}, siblings: null },
    );

    // In the frame's own axes this is the upright case: 450x135, with the
    // image at (100,77.5) and 240x135.
    expect(frame.rotation).toBeCloseTo(30, 6);
    expect(frame.bounds.width).toBeCloseTo(450, 6);
    expect(frame.bounds.height).toBeCloseTo(135, 6);
    expect(image.rotation).toBeCloseTo(30, 6);
    expect(image.width).toBeCloseTo(240, 6);
    expect(image.height).toBeCloseTo(135, 6);
    const expectedCentre = toStage({ x: 220, y: 145 });
    expect(centreOf(image).x).toBeCloseTo(expectedCentre.x, 6);
    expect(centreOf(image).y).toBeCloseTo(expectedCentre.y, 6);
    expect(box.width).toBeCloseTo(150, 6);
    expect(box.height).toBeCloseTo(135, 6);
  });

  it('leaves a selection free to stretch when no image in it has the box ticked', () => {
    const { picture: image, box, frame } = resizeTo(
      'middle-right',
      { x: 400, y: 145 },
      { x: 550, y: 145 },
      selection({ preserveAspectRatio: false }),
    );

    expectBox(frame.bounds, { x: 100, y: 100, width: 450, height: 90 });
    expectBox(image, { x: 100, y: 100, width: 240, height: 90 });
    expectBox(box, { x: 400, y: 100, width: 150, height: 90 });
  });
});
