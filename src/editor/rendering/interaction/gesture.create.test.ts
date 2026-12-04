import { describe, expect, it } from 'vitest';

import { ctxOf, docOf, effectsOf, last, LEFT_PRESS, move, NEW_ITEM_ID, playPure, press, release } from '../../../test/gestureTable';
import { IDLE_STATE } from './gesture';
import type { PressTarget } from './gestureTypes';
import { NO_MODIFIERS } from './modifiers';

// The gesture machine's rows for the create tools (E9, ported from the hook
// test: each title is the old test's, H1 to H3 and H24 of the E9 ledger in
// docs/reviews/progress/pr-13b.md).

const blankCanvas: PressTarget = { kind: 'canvas', surface: true };
const empty = ctxOf(docOf([]), [], 1, 'rectangle');

describe('step: the create tools', () => {
  // The stage names the canvas's background and its checkerboard surface
  // alike (`isCanvasSurface`): both reach step as the same press.
  it('starts a create session from a blank-canvas mouse down', () => {
    const results = playPure(empty, [press(empty, blankCanvas, { x: 120, y: 160 }, LEFT_PRESS)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[]]);
    expect(last(results).state.gesture).toMatchObject({ kind: 'create', itemId: NEW_ITEM_ID, previewItem: null, guides: [] });
  });

  it('starts a create session from checkerboard surface clicks', () => {
    const results = playPure(empty, [press(empty, blankCanvas, { x: 120, y: 160 }, LEFT_PRESS)], IDLE_STATE);
    expect(last(results).state.gesture.kind).toBe('create');
  });

  it('commits a created item and returns to arrow mode on mouse up', () => {
    const results = playPure(
      empty,
      [press(empty, blankCanvas, { x: 120, y: 160 }, LEFT_PRESS), release(empty, { x: 360, y: 280 }, NO_MODIFIERS)],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([
      [],
      [
        { kind: 'add-item', item: expect.objectContaining({ id: NEW_ITEM_ID, kind: 'rectangle', x: 120, y: 160, width: 240, height: 120 }) },
        { kind: 'set-tool', tool: 'select' },
      ],
    ]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  it('cancels a create session when the active tool changes back to select', () => {
    const results = playPure(
      empty,
      [
        press(empty, blankCanvas, { x: 120, y: 160 }, LEFT_PRESS),
        move(empty, { x: 200, y: 220 }, NO_MODIFIERS, 1),
        { ctx: ctxOf(docOf([]), [], 1, 'select') },
      ],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([[], [], []]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });
});
