import { describe, expect, it } from 'vitest';

import { createImageItem, createRectangleItem } from '../../document/documentDefaults';
import { ctxOf, docOf, doubleClick, effectsOf, last, LEFT_PRESS, move, playPure, press } from '../../../test/gestureTable';
import { IDLE_STATE } from './gesture';
import type { GestureEffect, PressTarget } from './gestureTypes';
import { NO_MODIFIERS, type Modifiers } from './modifiers';

// The gesture machine's rows for Alt-click selection cycling (E9, ported from
// the hook test: each title is the old test's, H91 to H98 of the E9 ledger in
// docs/reviews/progress/pr-13b.md). The old presses had native events.

const ALT: Modifiers = { ...NO_MODIFIERS, alt: true };
const altPress = { ...LEFT_PRESS, mods: ALT };
const blankCanvas: PressTarget = { kind: 'canvas', surface: true };
const onTop: PressTarget = { kind: 'item', itemId: 'top', nodeId: 'top' };
/** What a cycle to `nodeId` emits: the vertex sub-selection cleared, then the selection. */
const cycledTo = (nodeId: string): GestureEffect[] => [
  { kind: 'select-vertex', selection: null },
  { kind: 'select', nodeId },
];

const bottom = createRectangleItem({ id: 'bottom', x: 0, y: 0, width: 300, height: 300 });
const lockedMiddle = createRectangleItem({ id: 'locked-middle', x: 50, y: 50, width: 200, height: 200, locked: true });
const top = createRectangleItem({ id: 'top', x: 100, y: 100, width: 100, height: 100 });
const stack = docOf([bottom, lockedMiddle, top]);
const lockedOnly = docOf([lockedMiddle]);
const overlap = { x: 150, y: 150 };

describe('step: alt-click selection cycling', () => {
  it('selects the item under the pointer without starting a drag when nothing there is selected', () => {
    const ctx = ctxOf(stack, [], 1, 'select');
    // Moving with the button still down does not pick the item up.
    const results = playPure(ctx, [press(ctx, onTop, overlap, altPress), move(ctx, { x: 190, y: 190 }, ALT, 1)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([cycledTo('top'), []]);
    results.forEach((result) => expect(result.state.gesture).toEqual({ kind: 'idle' }));
  });

  it('steps to the locked item underneath when the pressed item is already selected', () => {
    const ctx = ctxOf(stack, ['top'], 1, 'select');
    const results = playPure(ctx, [press(ctx, onTop, overlap, altPress)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([cycledTo('locked-middle')]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  it('wraps from the bottom of the stack back to the top', () => {
    const ctx = ctxOf(stack, ['bottom'], 1, 'select');
    expect(effectsOf(playPure(ctx, [press(ctx, onTop, overlap, altPress)], IDLE_STATE))).toEqual([cycledTo('top')]);
  });

  it('selects a locked item from a canvas-surface press, which is where clicks on locked items land', () => {
    const ctx = ctxOf(lockedOnly, [], 1, 'select');
    // No marquee follows the press.
    const results = playPure(ctx, [press(ctx, blankCanvas, overlap, altPress), move(ctx, { x: 240, y: 240 }, ALT, 1)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([cycledTo('locked-middle'), []]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  it('behaves like a plain blank-canvas click when nothing is under the pointer', () => {
    const ctx = ctxOf(docOf([top]), ['top'], 1, 'select');
    const results = playPure(ctx, [press(ctx, blankCanvas, { x: 600, y: 600 }, altPress)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[{ kind: 'select', nodeId: null }]]);
    expect(last(results).state.gesture.kind).toBe('pending-marquee');
  });

  it('leaves a plain click on a locked item alone', () => {
    const ctx = ctxOf(lockedOnly, [], 1, 'select');
    const results = playPure(ctx, [press(ctx, blankCanvas, overlap, LEFT_PRESS)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[{ kind: 'select', nodeId: null }]]);
  });

  it('does not cycle with a non-select tool or the middle button', () => {
    const create = ctxOf(lockedOnly, [], 1, 'rectangle');
    const created = playPure(create, [press(create, blankCanvas, overlap, altPress)], IDLE_STATE);
    expect(effectsOf(created)).toEqual([[]]);
    expect(last(created).state.gesture.kind).toBe('create');

    const select = ctxOf(lockedOnly, [], 1, 'select');
    const middle = playPure(select, [press(select, blankCanvas, overlap, { ...altPress, button: 1 })], IDLE_STATE);
    expect(effectsOf(middle).flat()).not.toContainEqual({ kind: 'select', nodeId: 'locked-middle' });
  });

  it('commits an open crop session before moving the selection on', () => {
    const image = {
      ...createImageItem({ src: 'data:image/png;base64,AAA', mimeType: 'image/png', originalWidth: 160, originalHeight: 90 }),
      id: 'cropping-image',
      x: 600,
      y: 600,
    };
    const ctx = ctxOf(docOf([lockedMiddle, image]), ['cropping-image'], 1, 'select');
    const onImage = { kind: 'item', itemId: 'cropping-image', nodeId: 'cropping-image' } as const;
    const results = playPure(ctx, [...doubleClick(ctx, onImage, { x: 650, y: 640 }, 1), press(ctx, blankCanvas, overlap, altPress)], IDLE_STATE);
    expect(results[2].state.crop).not.toBeNull();
    expect(last(results).state.crop).toBeNull();
    expect(last(results).effects).toContainEqual({ kind: 'select', nodeId: 'locked-middle' });
  });
});
