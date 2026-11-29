import { describe, expect, it } from 'vitest';

import { createImageItem, createRectangleItem } from '../document/documentDefaults';
import type { CanvasItem, ImageCanvasItem } from '../document/documentTypes';

import type { ResizeHandle } from './interactionGeometry';
import {
  createGroupResizeSession,
  resolveInteractionSession,
  type SelectionFrame,
  type SessionWithModifiers,
} from './interactionSession';
import { getItemSelectionPoints, rotatePoint } from './selectionGeometry';
import type { Point } from './transformGeometry';

const canvasBounds = { x: 0, y: 0, width: 4000, height: 4000 };

// A 160x90 image beside a 100x90 box: a 300x90 frame at (100,100).
const upright: SelectionFrame = { bounds: { x: 100, y: 100, width: 300, height: 90 }, rotation: 0 };
const IMAGE_RATIO = 160 / 90;

function picture(overrides: Partial<ImageCanvasItem> = {}): ImageCanvasItem {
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

function selection(imageOverrides: Partial<ImageCanvasItem> = {}): CanvasItem[] {
  return [picture(imageOverrides), createRectangleItem({ id: 'box', x: 300, y: 100, width: 100, height: 90 })];
}

function centreOf(item: CanvasItem): Point {
  const corners = getItemSelectionPoints(item);
  return {
    x: corners.reduce((sum, corner) => sum + corner.x, 0) / corners.length,
    y: corners.reduce((sum, corner) => sum + corner.y, 0) / corners.length,
  };
}

// Presses the handle on its centre and drags it to `pointer`. Snapping is off
// unless a test turns it on: these are about what the frame does to the items.
function resizeTo(
  handle: ResizeHandle,
  press: Point,
  pointer: Point,
  selected: CanvasItem[],
  options: { frame?: SelectionFrame; modifiers?: Partial<SessionWithModifiers> } = {},
) {
  const session = createGroupResizeSession(handle, press, {
    selectedItems: selected,
    siblingItems: [],
    activeSelectionFrame: options.frame ?? upright,
  });
  if (!session) throw new Error('Expected a group resize session.');
  const resolved = resolveInteractionSession(
    { ...session, snapDisabled: true, ...options.modifiers } as SessionWithModifiers,
    pointer,
    { stageBounds: canvasBounds },
  );
  if (resolved.kind !== 'group-resize') throw new Error('Expected a group resize session.');
  const image = resolved.previewItems.find((item) => item.id === 'picture');
  const box = resolved.previewItems.find((item) => item.id === 'box');
  if (image?.kind !== 'image' || !box) throw new Error('Expected the picture and the box.');
  return { picture: image, box };
}

function expectBox(item: CanvasItem, expected: { x: number; y: number; width: number; height: number }) {
  expect(item.x).toBeCloseTo(expected.x, 6);
  expect(item.y).toBeCloseTo(expected.y, 6);
  expect(item.width).toBeCloseTo(expected.width, 6);
  expect(item.height).toBeCloseTo(expected.height, 6);
}

describe('group resize and an image set to preserve its aspect ratio', () => {
  it('moves the image without growing it when the middle-right handle widens the frame', () => {
    // The frame goes from 300 to 450 wide: 1.5 times across, 1 time down.
    const { picture: image, box } = resizeTo('middle-right', { x: 400, y: 145 }, { x: 550, y: 145 }, selection());

    // The image's centre was 80 into the frame and is now 120 into it.
    expectBox(image, { x: 140, y: 100, width: 160, height: 90 });
    // The box beside it is stretched with the frame, as before.
    expectBox(box, { x: 400, y: 100, width: 150, height: 90 });
  });

  it('shrinks the image in proportion when the middle-right handle narrows the frame', () => {
    // Half as wide: the image is half the size and centred in its half-wide slot.
    const { picture: image, box } = resizeTo('middle-right', { x: 400, y: 145 }, { x: 250, y: 145 }, selection());

    expectBox(image, { x: 100, y: 122.5, width: 80, height: 45 });
    expectBox(box, { x: 200, y: 100, width: 50, height: 90 });
  });

  it('moves the image without growing it when the bottom-center handle makes the frame taller', () => {
    const { picture: image, box } = resizeTo('bottom-center', { x: 250, y: 190 }, { x: 250, y: 280 }, selection());

    expectBox(image, { x: 100, y: 145, width: 160, height: 90 });
    expectBox(box, { x: 300, y: 100, width: 100, height: 180 });
  });

  it('scales the image by the smaller factor when a corner is dragged without Shift', () => {
    // 1.5 times as wide and twice as tall: the image grows 1.5 times.
    const { picture: image, box } = resizeTo('bottom-right', { x: 400, y: 190 }, { x: 550, y: 280 }, selection());

    expectBox(image, { x: 100, y: 122.5, width: 240, height: 135 });
    expectBox(box, { x: 400, y: 100, width: 150, height: 180 });
  });

  it('scales the picture inside the image by the same factor both ways', () => {
    const { picture: image } = resizeTo('bottom-right', { x: 400, y: 190 }, { x: 550, y: 280 }, selection());

    expect(image.sourceTransform.width).toBeCloseTo(240, 6);
    expect(image.sourceTransform.height).toBeCloseTo(135, 6);
  });

  it('fills its share of the frame when the resize is proportional (Shift on a corner)', () => {
    const { picture: image, box } = resizeTo('bottom-right', { x: 400, y: 190 }, { x: 550, y: 190 }, selection(), {
      modifiers: { shiftConstrain: true },
    });

    expectBox(image, { x: 100, y: 100, width: 240, height: 135 });
    expectBox(box, { x: 400, y: 100, width: 150, height: 135 });
  });

  it('keeps the image in proportion when a handle is dragged past the opposite edge', () => {
    // The right edge ends up 150 left of the left edge: a 150 wide frame from -50 to 100.
    const { picture: image } = resizeTo('middle-right', { x: 400, y: 145 }, { x: -50, y: 145 }, selection());

    expectBox(image, { x: -50, y: 122.5, width: 80, height: 45 });
  });

  it('keeps a turned image at its angle, in proportion and inside the frame', () => {
    // A 160x90 image turned 30 degrees about its top-left corner at (200,100).
    // Its outline spans x 155..338.56 and y 100..257.94.
    const turned = picture({ x: 200, y: 100, rotation: 30 });
    const corners = getItemSelectionPoints(turned);
    const xs = corners.map((corner) => corner.x);
    const ys = corners.map((corner) => corner.y);
    const frame: SelectionFrame = {
      bounds: {
        x: Math.min(...xs),
        y: 100,
        width: 600 - Math.min(...xs),
        height: Math.max(...ys) - 100,
      },
      rotation: 0,
    };
    const selected = [
      turned,
      createRectangleItem({ id: 'box', x: 500, y: 100, width: 100, height: frame.bounds.height }),
    ];
    const right = frame.bounds.x + frame.bounds.width;
    const middle = frame.bounds.y + frame.bounds.height / 2;

    // Twice as wide: without the box ticked the image would become a wider,
    // flatter box at a shallower angle.
    const { picture: image } = resizeTo(
      'middle-right',
      { x: right, y: middle },
      { x: right + frame.bounds.width, y: middle },
      selected,
      { frame },
    );

    expect(image.rotation).toBeCloseTo(30, 6);
    expect(image.width).toBeCloseTo(160, 6);
    expect(image.height).toBeCloseTo(90, 6);
    const before = centreOf(turned);
    const after = centreOf(image);
    expect(after.x).toBeCloseTo(frame.bounds.x + (before.x - frame.bounds.x) * 2, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    for (const corner of getItemSelectionPoints(image)) {
      expect(corner.x).toBeGreaterThanOrEqual(frame.bounds.x - 1e-6);
      expect(corner.x).toBeLessThanOrEqual(frame.bounds.x + frame.bounds.width * 2 + 1e-6);
    }
  });

  it('does the same inside a rotated frame', () => {
    // The upright selection, turned 30 degrees as a whole about the frame's centre.
    const frameCentre = { x: 250, y: 145 };
    const turnedImage = picture({
      ...rotatePoint({ x: 100, y: 100 }, frameCentre, 30),
      rotation: 30,
    });
    const turnedBox = {
      ...createRectangleItem({ id: 'box', width: 100, height: 90 }),
      ...rotatePoint({ x: 300, y: 100 }, frameCentre, 30),
      rotation: 30,
    };
    const frame: SelectionFrame = { bounds: upright.bounds, rotation: 30 };
    const toStage = (point: Point) => rotatePoint(point, frameCentre, 30);

    // The middle-right handle, 150 further along the frame's own axis.
    const { picture: image, box } = resizeTo(
      'middle-right',
      toStage({ x: 400, y: 145 }),
      toStage({ x: 550, y: 145 }),
      [turnedImage, turnedBox],
      { frame },
    );

    // In the frame's own axes this is the upright case: the image keeps its
    // size and its centre moves from 80 to 120 into the frame.
    expect(image.rotation).toBeCloseTo(30, 6);
    expect(image.width).toBeCloseTo(160, 6);
    expect(image.height).toBeCloseTo(90, 6);
    const expectedCentre = toStage({ x: 220, y: 145 });
    expect(centreOf(image).x).toBeCloseTo(expectedCentre.x, 6);
    expect(centreOf(image).y).toBeCloseTo(expectedCentre.y, 6);
    expect(box.width).toBeCloseTo(150, 6);
    expect(box.height).toBeCloseTo(90, 6);
  });

  it('still stretches an image whose box is unticked', () => {
    const { picture: image } = resizeTo(
      'middle-right',
      { x: 400, y: 145 },
      { x: 550, y: 145 },
      selection({ preserveAspectRatio: false }),
    );

    expectBox(image, { x: 100, y: 100, width: 240, height: 90 });
    expect(image.width / image.height).not.toBeCloseTo(IMAGE_RATIO, 2);
  });
});
