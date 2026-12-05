import { describe, expect, it } from 'vitest';

import { createImageItem, createLineItem, createRectangleItem } from '../../document/documentDefaults';
import type { CanvasTool, ImageCanvasItem, PolygonCanvasItem } from '../../document/documentTypes';
import type { Point } from '../../geometry/transform2d';
import { ctxOf, docOf, keys, LEFT_PRESS, move, play, playPure, press, release, type PressInput } from '../../../test/gestureTable';
import { startCropMode } from './cropDrag';
import { IDLE_STATE } from './gesture';
import type { GestureContext, GestureState, PressTarget } from './gestureTypes';
import { NO_MODIFIERS, type Modifiers } from './modifiers';

// Modifiers take effect at once (approved by Mike 12-04; the step list and
// the planning session's answers are in docs/reviews/progress/gestures.md): a
// keydown or keyup of Shift, Alt, Ctrl or Cmd during a gesture steps it again
// at its last point with the new keys. The keys are read from each event's
// own flags, so a keyup that never arrives is put right by the next move.

const SHIFT: Modifiers = { ...NO_MODIFIERS, shift: true };
const CTRL: Modifiers = { ...NO_MODIFIERS, ctrl: true };
const ALT: Modifiers = { ...NO_MODIFIERS, alt: true };
const CMD: Modifiers = { ...NO_MODIFIERS, command: true };

const rect = createRectangleItem({ id: 'rect', x: 300, y: 300, width: 200, height: 120 });
// A sibling whose left edge (x = 620) a drag of the rectangle snaps to.
const sibling = createRectangleItem({ id: 'sibling', x: 620, y: 300, width: 100, height: 80 });
const doc = docOf([rect, sibling]);

const ctxWith = (selected: string[], tool: CanvasTool): GestureContext => ctxOf(doc, selected, 1, tool);
/** The rectangle alone, where a drag of it 100 right and 15 down snaps to nothing. */
const aloneWith = (selected: string[]): GestureContext => ctxOf(docOf([rect]), selected, 1, 'select');
const onRect: PressTarget = { kind: 'item', itemId: 'rect', nodeId: 'rect' };
const BLANK: PressTarget = { kind: 'canvas', surface: true };

/**
 * A press and a move with no keys, then the keys changing with the pointer
 * still: the result must be what a move with those keys at that point gives.
 */
function expectKeysAsAMove(ctx: GestureContext, target: PressTarget, at: Point, to: Point, mods: Modifiers, from: GestureState, input: PressInput) {
  const base = [press(ctx, target, at, input), move(ctx, to, NO_MODIFIERS, 1)];
  const [, moved, stepped] = playPure(ctx, [...base, keys(mods)], from);
  const [, , reference] = play(ctx, [...base, move(ctx, to, mods, 1)], from);
  expect(stepped.state.gesture).toEqual(reference.state.gesture);
  expect(stepped.state.crop).toEqual(reference.state.crop);
  expect(stepped.effects).toEqual(reference.effects);
  return { moved, stepped };
}

describe('step: a key pressed or released mid-gesture steps it again at its last point', () => {
  it('a drag: Shift locks the axis at once, Ctrl turns the snap off at once', () => {
    const alone = aloneWith(['rect']);
    // 100 right and 15 down: off the axis.
    const { moved, stepped } = expectKeysAsAMove(alone, onRect, { x: 320, y: 330 }, { x: 420, y: 345 }, SHIFT, IDLE_STATE, LEFT_PRESS);
    expect(moved.state.gesture).toMatchObject({ kind: 'drag', previewItem: { y: 315 } });
    expect(stepped.state.gesture).toMatchObject({ kind: 'drag', previewItem: { y: 300 }, axisLock: 'x' });
    // Close to the sibling: the snap pulls the right edge onto 620; Ctrl or Cmd lets go of it.
    const ctx = ctxWith(['rect'], 'select');
    for (const off of [CTRL, CMD]) {
      const near = expectKeysAsAMove(ctx, onRect, { x: 320, y: 330 }, { x: 436, y: 330 }, off, IDLE_STATE, LEFT_PRESS);
      expect(near.moved.state.gesture).toMatchObject({ previewItem: { x: 420 } });
      expect(near.stepped.state.gesture).toMatchObject({ previewItem: { x: 416 } });
    }
  });

  it('a resize: Shift keeps the aspect, Alt scales from the centre, Ctrl turns the snap off, each at once', () => {
    const ctx = ctxWith(['rect'], 'select');
    const corner: PressTarget = { kind: 'handle', owner: { itemId: 'rect' }, handle: 'bottom-right' };
    for (const mods of [SHIFT, ALT, CTRL]) {
      const { moved, stepped } = expectKeysAsAMove(ctx, corner, { x: 500, y: 420 }, { x: 560, y: 430 }, mods, IDLE_STATE, LEFT_PRESS);
      expect(stepped.state.gesture).not.toEqual(moved.state.gesture);
    }
  });

  it('a rotate: Shift steps it to 22.5 degrees at once', () => {
    const ctx = ctxWith(['rect'], 'select');
    const rotater: PressTarget = { kind: 'handle', owner: { itemId: 'rect' }, handle: 'rotater' };
    const { stepped } = expectKeysAsAMove(ctx, rotater, { x: 400, y: 260 }, { x: 470, y: 280 }, SHIFT, IDLE_STATE, LEFT_PRESS);
    const rotation = (stepped.state.gesture as { previewItem: { rotation: number } }).previewItem.rotation;
    expect(Math.abs(rotation / 22.5 - Math.round(rotation / 22.5))).toBeLessThan(1e-9);
  });

  it('a create session: Shift squares the rectangle at once', () => {
    const ctx = ctxWith([], 'rectangle');
    const { stepped } = expectKeysAsAMove(ctx, BLANK, { x: 100, y: 100 }, { x: 260, y: 180 }, SHIFT, IDLE_STATE, LEFT_PRESS);
    const drawn = (stepped.state.gesture as { previewItem: { width: number; height: number } }).previewItem;
    expect(drawn.width).toBe(drawn.height);
  });

  it('a drag, a resize and a rotate of a multi-selection: Shift at once', () => {
    const ctx = ctxWith(['rect', 'sibling'], 'select');
    const [fitted] = play(ctx, [{ ctx }], IDLE_STATE);
    const targets: Array<[PressTarget, Point, Point]> = [
      [onRect, { x: 320, y: 330 }, { x: 420, y: 345 }],
      [{ kind: 'handle', owner: 'selection', handle: 'bottom-right' }, { x: 720, y: 420 }, { x: 780, y: 430 }],
      [{ kind: 'handle', owner: 'selection', handle: 'rotater' }, { x: 510, y: 260 }, { x: 580, y: 280 }],
    ];
    for (const [target, at, to] of targets) {
      const { moved, stepped } = expectKeysAsAMove(ctx, target, at, to, SHIFT, fitted.state, LEFT_PRESS);
      expect(stepped.state.gesture).not.toEqual(moved.state.gesture);
    }
  });

  it('a crop drag: Ctrl turns the snap off at once', () => {
    const picture: ImageCanvasItem = {
      ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300, x: 300, y: 300, width: 200, height: 150 }),
      id: 'picture',
    };
    // Its frame's right edge (500) snaps to the sibling's left edge (520).
    const target = createRectangleItem({ id: 'target', x: 520, y: 100, width: 50, height: 50 });
    const ctx = ctxOf(docOf([picture, target]), ['picture'], 1, 'select');
    const cropping: GestureState = { ...IDLE_STATE, crop: startCropMode(picture) };
    const { moved, stepped } = expectKeysAsAMove(ctx, { kind: 'crop-frame-handle', handle: 'middle-right' }, { x: 500, y: 375 }, { x: 512, y: 375 }, CTRL, cropping, LEFT_PRESS);
    expect(stepped.state.crop).not.toEqual(moved.state.crop);
  });
});

describe('step: a polygon point under Shift (PR 280\'s edge lock)', () => {
  // A bent line, (200,300) to (400,400) to (700,360): its end set off along its one segment.
  const line = createLineItem({ id: 'line', vertices: [{ x: 200, y: 300 }, { x: 400, y: 400 }, { x: 700, y: 360 }] });
  const ctx = ctxOf(docOf([line]), ['line'], 1, 'select');
  const end: PressTarget = { kind: 'vertex', itemId: 'line', index: 2 };

  it('Shift locks the point to the neighbor\'s edge at once; released, it follows the pointer again; pressed again, the same edge', () => {
    // Ctrl too, so nothing snaps and the lock alone moves it.
    const shiftCtrl: Modifiers = { ...SHIFT, ctrl: true };
    const results = playPure(
      ctx,
      [press(ctx, end, { x: 700, y: 360 }, LEFT_PRESS), move(ctx, { x: 800, y: 380 }, CTRL, 1), keys(shiftCtrl), keys(CTRL), keys(shiftCtrl)],
      IDLE_STATE,
    );
    const pointOf = (index: number) => (results[index].state.gesture as { previewItem: PolygonCanvasItem }).previewItem.vertices[2];
    expect(pointOf(1)).toEqual({ x: 800, y: 380 });
    // On the line through (400,400) and (700,360): it runs along (300,-40).
    const locked = pointOf(2);
    expect((locked.x - 400) * -40 - (locked.y - 400) * 300).toBeCloseTo(0, 6);
    expect(pointOf(3)).toEqual({ x: 800, y: 380 });
    expect(pointOf(4)).toEqual(locked);
    expect(results[2].state.gesture).toMatchObject({ edgeLock: 1 });
  });
});

describe('step: what keys change nothing', () => {
  it('the marquee, a pending press, a pan and the zoom box: no keys are read until a drag reads them', () => {
    const cases: Array<[GestureContext, PressTarget, PressInput, Point]> = [
      [ctxWith([], 'select'), BLANK, LEFT_PRESS, { x: 150, y: 150 }],
      [ctxWith(['rect'], 'select'), onRect, { ...LEFT_PRESS, mods: SHIFT }, { x: 101, y: 100 }],
      [ctxWith([], 'select'), BLANK, { ...LEFT_PRESS, button: 1 }, { x: 150, y: 150 }],
      [ctxWith([], 'zoom'), BLANK, LEFT_PRESS, { x: 150, y: 150 }],
    ];
    for (const [ctx, target, input, to] of cases) {
      const results = playPure(ctx, [press(ctx, target, { x: 100, y: 100 }, input), move(ctx, to, input.mods, input.button === 1 ? 4 : 1), keys(ALT)], IDLE_STATE);
      expect(results[2].effects).toEqual([]);
      expect(results[2].state.gesture).toEqual(results[1].state.gesture);
    }
    // A pending press stays one: the keys move nothing, so no drag starts.
    const ctx = ctxWith([], 'select');
    const pending = playPure(ctx, [press(ctx, BLANK, { x: 100, y: 100 }, LEFT_PRESS), keys(SHIFT)], IDLE_STATE);
    expect(pending[1].state.gesture.kind).toBe('pending-marquee');
  });

  it('the zoom box keeps the direction its press chose: Alt picks it at the press, it constrains nothing', () => {
    const ctx = ctxWith([], 'zoom');
    const results = playPure(ctx, [press(ctx, BLANK, { x: 100, y: 100 }, LEFT_PRESS), keys(ALT), release(ctx, { x: 100, y: 100 }, ALT)], IDLE_STATE);
    expect(results[1].state.gesture).toMatchObject({ kind: 'zoom-box', zoomOut: false });
    expect(results[2].effects).toContainEqual({ kind: 'zoom-step', around: { x: 100, y: 100 }, zoomOut: false });
  });

  it('a key while nothing runs, and the same keys again (a repeat), step nothing', () => {
    const ctx = ctxWith(['rect'], 'select');
    const [idle] = playPure(ctx, [keys(SHIFT)], IDLE_STATE);
    expect(idle.state).toBe(IDLE_STATE);
    const results = playPure(ctx, [press(ctx, onRect, { x: 320, y: 330 }, LEFT_PRESS), move(ctx, { x: 420, y: 345 }, SHIFT, 1), keys(SHIFT)], IDLE_STATE);
    expect(results[2].state).toBe(results[1].state);
    expect(results[2].effects).toEqual([]);
  });
});

describe('step: the release commits with the keys held last', () => {
  it('Shift released before the button: the drag is dropped off the axis, where the pointer is', () => {
    const ctx = aloneWith(['rect']);
    const results = playPure(
      ctx,
      [press(ctx, onRect, { x: 320, y: 330 }, LEFT_PRESS), move(ctx, { x: 420, y: 345 }, SHIFT, 1), keys(NO_MODIFIERS), release(ctx, { x: 420, y: 345 }, NO_MODIFIERS)],
      IDLE_STATE,
    );
    expect(results[3].effects).toEqual([{ kind: 'update-item', itemId: 'rect', changes: expect.objectContaining({ x: 400, y: 315 }) }]);
  });

  it('a keyup that never arrives: the next move, with its own keys, puts the drag right', () => {
    const ctx = aloneWith(['rect']);
    const results = playPure(
      ctx,
      [press(ctx, onRect, { x: 320, y: 330 }, LEFT_PRESS), move(ctx, { x: 420, y: 345 }, NO_MODIFIERS, 1), keys(SHIFT), move(ctx, { x: 421, y: 346 }, NO_MODIFIERS, 1)],
      IDLE_STATE,
    );
    expect(results[2].state.gesture).toMatchObject({ previewItem: { y: 300 } });
    expect(results[3].state.gesture).toMatchObject({ previewItem: { x: 401, y: 316 } });
  });
});
