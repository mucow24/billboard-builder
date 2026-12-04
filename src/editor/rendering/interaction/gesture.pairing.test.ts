import { describe, expect, it } from 'vitest';

import { createDefaultProjectDocument, createImageItem, createRectangleItem } from '../../document/documentDefaults';
import type { ImageCanvasItem, ProjectDocument } from '../../document/documentTypes';
import { createGroupNode } from '../../document/sceneGraph';
import type { Point } from '../../geometry/transform2d';
import { ctxOf, docOf, LEFT_PRESS, move, playPure, press, release, type PressInput } from '../../../test/gestureTable';
import { startCropMode } from './cropDrag';
import { IDLE_STATE } from './gesture';
import type { GestureContext, GestureState, PressTarget } from './gestureTypes';
import { NO_MODIFIERS } from './modifiers';

// The gesture machine's rows for an item's double-click, paired in step from
// two presses (4.5, commit 2): itemDoubleClick.ts's pairPress and
// dropIfDragged, with the press's place among the page's presses.

const image: ImageCanvasItem = {
  ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300, x: 300, y: 300, width: 200, height: 150 }),
  id: 'picture',
};
const imageSelected = ctxOf(docOf([image]), ['picture'], 1, 'select');
const onImage: PressTarget = { kind: 'item', itemId: 'picture', nodeId: 'picture' };
const middle = { x: 400, y: 375 };
const inCrop: GestureState = { ...IDLE_STATE, crop: startCropMode(image) };

const leaf = createRectangleItem({ id: 'leaf', x: 340, y: 180, width: 130, height: 76 });
const nested = { ...createGroupNode([leaf], 'Nested'), id: 'nested' };
const outer = { ...createGroupNode([nested], 'Outer'), id: 'outer' };
const groupDoc: ProjectDocument = { ...createDefaultProjectDocument(), nodes: [outer] };
const outerSelected = ctxOf(groupDoc, ['outer'], 1, 'select');
const onLeaf: PressTarget = { kind: 'item', itemId: 'leaf', nodeId: 'outer' };
const inLeaf = { x: 400, y: 220 };

/** The n-th press on the page, at `timeMs`. */
const nth = (serial: number, timeMs: number): PressInput => ({ ...LEFT_PRESS, serial, timeMs });

/** Press, release, then a second press: the second one's result. */
function secondOf(ctx: GestureContext, target: PressTarget, first: Point, second: Point, input: PressInput, from: GestureState) {
  const results = playPure(ctx, [press(ctx, target, first, nth(1, 0)), release(ctx, first, NO_MODIFIERS), press(ctx, target, second, input)], from);
  return results[2];
}

describe('step: an item\'s double-click from two presses', () => {
  it('pairs the next press on the same item under 400 ms, and the second press is only the double-click: crop mode, no selection, no pickup', () => {
    const second = secondOf(imageSelected, onImage, middle, middle, nth(2, 399), IDLE_STATE);
    expect(second.state.crop?.itemId).toBe('picture');
    expect(second.effects).toEqual([]);
    expect(second.state.gesture).toEqual({ kind: 'idle' });
    expect(second.state.lastItemPress).toBeNull();
  });

  it('makes two presses of presses 400 ms apart: the second picks the item up and is kept for the next', () => {
    const second = secondOf(imageSelected, onImage, middle, middle, nth(2, 400), IDLE_STATE);
    expect(second.state.crop).toBeNull();
    expect(second.state.gesture).toMatchObject({ kind: 'drag', itemId: 'picture' });
    expect(second.state.lastItemPress).toEqual({ itemId: 'picture', nodeId: 'picture', at: 400, clientX: 400, clientY: 375, pressSerial: 2 });
  });

  it('pairs presses up to 6 screen pixels apart, and not 7', () => {
    expect(secondOf(imageSelected, onImage, middle, { x: 406, y: 375 }, nth(2, 100), IDLE_STATE).state.crop?.itemId).toBe('picture');
    expect(secondOf(imageSelected, onImage, middle, { x: 407, y: 375 }, nth(2, 100), IDLE_STATE).state.crop).toBeNull();
  });

  it('pairs only presses next to each other among the page\'s presses', () => {
    expect(secondOf(imageSelected, onImage, middle, middle, nth(3, 100), IDLE_STATE).state.crop).toBeNull();
  });

  it('pairs with nothing once the held pointer has moved 3 screen pixels from the first press; a move with no button held, or 2 pixels, keeps it', () => {
    const pressAgain = (moves: ReturnType<typeof move>[]) =>
      playPure(
        imageSelected,
        [press(imageSelected, onImage, middle, nth(1, 0)), ...moves, release(imageSelected, middle, NO_MODIFIERS), press(imageSelected, onImage, middle, nth(2, 200))],
        IDLE_STATE,
      ).at(-1);
    const dragged = pressAgain([move(imageSelected, { x: 403, y: 375 }, NO_MODIFIERS, 1), move(imageSelected, middle, NO_MODIFIERS, 1)]);
    expect(dragged?.state.crop).toBeNull();
    const nudged = pressAgain([move(imageSelected, { x: 402, y: 375 }, NO_MODIFIERS, 1), move(imageSelected, middle, NO_MODIFIERS, 1)]);
    expect(nudged?.state.crop?.itemId).toBe('picture');
    const hovered = playPure(
      imageSelected,
      [
        press(imageSelected, onImage, middle, nth(1, 0)),
        release(imageSelected, middle, NO_MODIFIERS),
        move(imageSelected, { x: 450, y: 375 }, NO_MODIFIERS, 0),
        press(imageSelected, onImage, middle, nth(2, 200)),
      ],
      IDLE_STATE,
    ).at(-1);
    expect(hovered?.state.crop?.itemId).toBe('picture');
  });

  it('keeps no press from an Alt press, so the press after it pairs with nothing', () => {
    const results = playPure(
      imageSelected,
      [
        press(imageSelected, onImage, middle, nth(1, 0)),
        press(imageSelected, onImage, middle, { ...nth(2, 100), mods: { ...NO_MODIFIERS, alt: true } }),
        press(imageSelected, onImage, middle, nth(3, 200)),
      ],
      IDLE_STATE,
    );
    expect(results[1].state.lastItemPress).toBeNull();
    expect(results[2].state.crop).toBeNull();
    expect(results[2].state.lastItemPress).toMatchObject({ pressSerial: 3 });
  });

  it('drills one level into the selected group, and the second press is only that: no pickup, no drill record', () => {
    const second = secondOf(outerSelected, onLeaf, inLeaf, inLeaf, nth(2, 100), IDLE_STATE);
    expect(second.effects).toEqual([{ kind: 'select', nodeId: 'nested' }]);
    expect(second.state).toMatchObject({ gesture: { kind: 'idle' }, drilldownSource: 'item-hit', drillClick: null, lastItemPress: null });
  });

  it('commits crop mode on a double-click of its picture, and the second press starts no pan of it', () => {
    const onPicture: PressTarget = { kind: 'crop-image' };
    const second = secondOf(imageSelected, onPicture, middle, middle, nth(2, 100), inCrop);
    expect(second.state.crop).toBeNull();
    expect(second.state.gesture).toEqual({ kind: 'idle' });
    expect(second.state.lastItemPress).toBeNull();
    // The picture never moved: crop mode ends with nothing to write.
    expect(second.effects).toEqual([]);
  });
});
