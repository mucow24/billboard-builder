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
import type { Point } from './transformGeometry';

const canvasBounds = { x: 0, y: 0, width: 4000, height: 4000 };

// A 160x90 image beside a 100x90 box: a 300x90 frame at (100,100).
const frame: SelectionFrame = { bounds: { x: 100, y: 100, width: 300, height: 90 }, rotation: 0 };
const IMAGE_RATIO = 160 / 90;

function selection(imageOverrides: Partial<ImageCanvasItem> = {}): CanvasItem[] {
  return [
    {
      ...createImageItem({
        x: 100,
        y: 100,
        src: 'data:image/png;base64,',
        mimeType: 'image/png',
        originalWidth: 160,
        originalHeight: 90,
      }),
      id: 'picture',
      ...imageOverrides,
    },
    createRectangleItem({ id: 'box', x: 300, y: 100, width: 100, height: 90 }),
  ];
}

// Presses the handle on its centre and drags it to `pointer`.
function resizeTo(
  handle: ResizeHandle,
  press: Point,
  pointer: Point,
  selected: CanvasItem[],
  modifiers: Partial<SessionWithModifiers> = {},
) {
  const session = createGroupResizeSession(handle, press, {
    selectedItems: selected,
    siblingItems: [],
    activeSelectionFrame: frame,
  });
  if (!session) throw new Error('Expected a group resize session.');
  const resolved = resolveInteractionSession(
    { ...session, snapDisabled: true, ...modifiers } as SessionWithModifiers,
    pointer,
    { stageBounds: canvasBounds },
  );
  if (resolved.kind !== 'group-resize') throw new Error('Expected a group resize session.');
  const picture = resolved.previewItems.find((item) => item.id === 'picture');
  const box = resolved.previewItems.find((item) => item.id === 'box');
  if (picture?.kind !== 'image' || !box) throw new Error('Expected the picture and the box.');
  return { picture, box };
}

describe('group resize and an image set to preserve its aspect ratio', () => {
  it('keeps the image in proportion when the middle-right handle widens the frame', () => {
    const { picture } = resizeTo('middle-right', { x: 400, y: 145 }, { x: 550, y: 145 }, selection());

    expect(picture.width / picture.height).toBeCloseTo(IMAGE_RATIO, 6);
  });

  it('keeps the image in proportion when the middle-right handle narrows the frame', () => {
    const { picture } = resizeTo('middle-right', { x: 400, y: 145 }, { x: 250, y: 145 }, selection());

    expect(picture.width / picture.height).toBeCloseTo(IMAGE_RATIO, 6);
  });

  it('keeps the image in proportion when the bottom-center handle makes the frame taller', () => {
    const { picture } = resizeTo('bottom-center', { x: 250, y: 190 }, { x: 250, y: 280 }, selection());

    expect(picture.width / picture.height).toBeCloseTo(IMAGE_RATIO, 6);
  });

  it('keeps the image in proportion when a corner is dragged without Shift', () => {
    // 1.5 times as wide and twice as tall.
    const { picture } = resizeTo('bottom-right', { x: 400, y: 190 }, { x: 550, y: 280 }, selection());

    expect(picture.width / picture.height).toBeCloseTo(IMAGE_RATIO, 6);
  });

  it('scales the picture inside the image by the same factor both ways', () => {
    const { picture } = resizeTo('bottom-right', { x: 400, y: 190 }, { x: 550, y: 280 }, selection());

    expect(picture.sourceTransform.width / picture.sourceTransform.height).toBeCloseTo(IMAGE_RATIO, 6);
    expect(picture.sourceTransform.width / picture.width).toBeCloseTo(1, 6);
  });

  it('still stretches an image whose box is unticked', () => {
    const { picture } = resizeTo(
      'middle-right',
      { x: 400, y: 145 },
      { x: 550, y: 145 },
      selection({ preserveAspectRatio: false }),
    );

    expect(picture.width).toBeCloseTo(240, 6);
    expect(picture.height).toBeCloseTo(90, 6);
  });
});
