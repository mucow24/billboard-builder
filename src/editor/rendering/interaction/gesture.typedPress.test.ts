import { describe, expect, it } from 'vitest';

import { createImageItem, createRectangleItem } from '../../document/documentDefaults';
import type { ImageCanvasItem } from '../../document/documentTypes';
import { ctxOf, docOf, LEFT_PRESS, playPure, press, type PressInput } from '../../../test/gestureTable';
import { startCropMode } from './cropDrag';
import { IDLE_STATE } from './gesture';
import type { GestureState, PressTarget } from './gestureTypes';
import { getShapeHandlePoints } from './interactionGeometry';

// The scene reports typed presses (4.5 (3a)): every target reports every
// press with its native event, and step decides what it is for. What the
// scene used to decide before it reported a press is decided here as it was:
// an item under another tool than Select is the canvas's, the handles and
// crop mode's controls take only the left button, and the right button
// presses nothing.

const BACK_BUTTON: PressInput = { ...LEFT_PRESS, button: 3 };
const RIGHT_BUTTON: PressInput = { ...LEFT_PRESS, button: 2 };

const box = createRectangleItem({ id: 'box', x: 100, y: 100, width: 200, height: 100 });
const picture: ImageCanvasItem = {
  ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300, x: 400, y: 300, width: 200, height: 150 }),
  id: 'picture',
};
const doc = docOf([box, picture]);
const boxSelected = ctxOf(doc, ['box'], 1, 'select');
const onBox: PressTarget = { kind: 'item', itemId: 'box', nodeId: 'box' };
const inBox = { x: 150, y: 150 };
const rightHandle = getShapeHandlePoints(box)['middle-right'];
const inCrop: GestureState = { ...IDLE_STATE, crop: startCropMode(picture) };
const pictureSelected = ctxOf(doc, ['picture'], 1, 'select');

describe('step: a typed press', () => {
  it('takes an item press under another tool than Select as a press on the canvas surface', () => {
    const rectangleTool = ctxOf(doc, ['box'], 1, 'rectangle');
    const [onItem] = playPure(rectangleTool, [press(rectangleTool, onBox, inBox, LEFT_PRESS)], IDLE_STATE);
    const [onCanvas] = playPure(rectangleTool, [press(rectangleTool, { kind: 'canvas', surface: true }, inBox, LEFT_PRESS)], IDLE_STATE);
    expect(onItem).toEqual(onCanvas);
    expect(onItem.state.gesture.kind).toBe('create');
    expect(onItem.state.lastItemPress).toBeNull();
  });

  it('ignores the right button, on an item, a handle, crop mode\'s picture or the canvas', () => {
    const presses: Array<[PressTarget, { x: number; y: number }, GestureState]> = [
      [onBox, inBox, IDLE_STATE],
      [{ kind: 'handle', owner: { itemId: 'box' }, handle: 'middle-right' }, rightHandle, IDLE_STATE],
      [{ kind: 'crop-image' }, { x: 500, y: 350 }, inCrop],
      [{ kind: 'canvas', surface: true }, { x: 900, y: 900 }, IDLE_STATE],
    ];
    for (const [target, point, from] of presses) {
      const [result] = playPure(boxSelected, [press(boxSelected, target, point, RIGHT_BUTTON)], from);
      expect(result.state).toBe(from);
      expect(result.effects).toEqual([]);
    }
  });

  it('takes a press with another button than the left on a handle, a vertex or an edge as a press on nothing the stage names', () => {
    const targets: PressTarget[] = [
      { kind: 'handle', owner: { itemId: 'box' }, handle: 'middle-right' },
      { kind: 'handle', owner: 'selection', handle: 'rotater' },
      { kind: 'vertex', itemId: 'box', index: 0 },
      { kind: 'edge', itemId: 'box', index: 0 },
    ];
    const [nothingNamed] = playPure(boxSelected, [press(boxSelected, { kind: 'canvas', surface: false }, rightHandle, BACK_BUTTON)], IDLE_STATE);
    for (const target of targets) {
      const [result] = playPure(boxSelected, [press(boxSelected, target, rightHandle, BACK_BUTTON)], IDLE_STATE);
      expect(result).toEqual(nothingNamed);
      expect(result.state.gesture.kind).toBe('idle');
    }
  });

  it('starts no crop drag from a press with another button than the left on crop mode\'s controls', () => {
    const targets: PressTarget[] = [
      { kind: 'crop-image' },
      { kind: 'crop-frame-handle', handle: 'middle-right' },
      { kind: 'crop-image-handle', handle: 'rotater' },
    ];
    for (const target of targets) {
      const [result] = playPure(pictureSelected, [press(pictureSelected, target, { x: 500, y: 350 }, BACK_BUTTON)], inCrop);
      expect(result.state).toEqual(inCrop);
      expect(result.effects).toEqual([]);
    }
  });
});
