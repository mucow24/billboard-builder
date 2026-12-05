import { describe, expect, it } from 'vitest';

import { createEllipseItem, createRectangleItem } from '../../document/documentDefaults';
import { createGroupNode } from '../../document/sceneGraph';
import type { Point } from '../../geometry/transform2d';
import { ctxOf, docOf, effectsOf, GOLDEN_PENTAGON, GOLDEN_STRAIGHT_LINE, goldenDocOf, last, LEFT_PRESS, move, playPure, press, release } from '../../../test/gestureTable';
import { guidesOf, IDLE_STATE, NO_GUIDES } from './gesture';
import { renderedItemsOf, selectionFramesOf } from './gestureDrags';
import type { GestureContext, GestureEffect, PressTarget } from './gestureTypes';
import { NO_MODIFIERS } from './modifiers';

// The gesture machine's rows for a press on blank canvas and the marquee
// (E9, ported from the hook test: each title is the old test's, H4, H25 to
// H27, H29 to H32 and H76 of the E9 ledger in docs/reviews/progress/pr-13b.md).
// play applies each select-exactly to the context, so a move that touches
// what is already selected lists no effect: one onSelectNodes per change.

const blankCanvas: PressTarget = { kind: 'canvas', surface: true };
const notCanvas: PressTarget = { kind: 'canvas', surface: false };
const clear: GestureEffect = { kind: 'select', nodeId: null };
const exactly = (...nodeIds: string[]): GestureEffect => ({ kind: 'select-exactly', nodeIds });

const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
const pair = ctxOf(docOf([first, second]), [], 1, 'select');

const marquee = (ctx: GestureContext, points: Point[], end: Point) => [
  press(ctx, blankCanvas, { x: 90, y: 90 }, LEFT_PRESS),
  ...points.map((point) => move(ctx, point, NO_MODIFIERS, 1)),
  release(ctx, end, NO_MODIFIERS),
];

describe('step: a press on blank canvas, and the marquee', () => {
  it('clears selection when the select tool clicks blank canvas', () => {
    const item = createRectangleItem({ id: 'item' });
    const ctx = ctxOf(docOf([item]), ['item'], 1, 'select');
    const results = playPure(ctx, [press(ctx, blankCanvas, { x: 10, y: 10 }, LEFT_PRESS)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[clear]]);
    expect(last(results).state.gesture).toEqual({ kind: 'pending-marquee', start: { x: 10, y: 10 } });
    expect(guidesOf(last(results).state)).toBe(NO_GUIDES);
  });

  // The Hand tool's press pans and selects nothing, as the stage has always
  // made it (4.5 commit 1 moved that rule into step; the old hook test
  // called the hook's stage press directly, past it, and saw a clear).
  it('ignores non-canvas stage mouse downs, and pans with the pan tool, selecting nothing', () => {
    const pan = ctxOf(docOf([first]), ['first'], 1, 'pan');
    const panned = playPure(pan, [press(pan, blankCanvas, { x: 50, y: 60 }, LEFT_PRESS)], IDLE_STATE);
    expect(effectsOf(panned)).toEqual([[]]);
    expect(last(panned).state.gesture.kind).toBe('pan');

    const select = ctxOf(docOf([first]), ['first'], 1, 'select');
    const shape = playPure(select, [press(select, notCanvas, { x: 50, y: 60 }, LEFT_PRESS)], IDLE_STATE);
    expect(effectsOf(shape)).toEqual([[]]);
    expect(last(shape).state).toBe(IDLE_STATE);
  });

  it('selects exactly the marquee hits when shift is held (no toggle, CS-10)', () => {
    const shift = { ...NO_MODIFIERS, shift: true };
    const ctx = ctxOf(docOf([first, second]), ['first'], 1, 'select');
    const results = playPure(
      ctx,
      [
        press(ctx, blankCanvas, { x: 90, y: 90 }, { ...LEFT_PRESS, mods: shift }),
        move(ctx, { x: 320, y: 180 }, shift, 1),
        release(ctx, { x: 320, y: 180 }, shift),
      ],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([[clear], [exactly('first', 'second')], [exactly('first', 'second')]]);
  });

  it('selects and deselects items while the marquee is still being dragged', () => {
    const points = [
      { x: 95, y: 95 },
      { x: 150, y: 120 },
      { x: 160, y: 125 },
      { x: 240, y: 120 },
      { x: 150, y: 120 },
      { x: 95, y: 95 },
      { x: 240, y: 120 },
    ];
    const results = playPure(pair, marquee(pair, points, { x: 240, y: 120 }), IDLE_STATE);
    expect(effectsOf(results)).toEqual([
      [clear],
      [],
      [exactly('first')],
      [],
      [exactly('first', 'second')],
      [exactly('first')],
      [exactly()],
      [exactly('first', 'second')],
      // The release applies the box once more, matching or not.
      [exactly('first', 'second')],
    ]);
    expect(results[2].state.gesture.kind).toBe('marquee');
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    // What the hook draws as selected once the store has the box's selection.
    const selected = ctxOf(pair.document, ['first', 'second'], 1, 'select');
    expect(selectionFramesOf(selected.scene, last(results).state.frame, renderedItemsOf(last(results).state, selected.scene)).renderedSelectedItems.map((item) => item.id)).toEqual([
      'first',
      'second',
    ]);
  });

  it('leaves the box selected on release after the selection was cleared mid-drag', () => {
    const results = playPure(
      pair,
      [
        press(pair, blankCanvas, { x: 90, y: 90 }, LEFT_PRESS),
        move(pair, { x: 150, y: 120 }, NO_MODIFIERS, 1),
        // Something else (Escape) clears the selection while the button is down.
        { ctx: pair },
        release(pair, { x: 160, y: 125 }, NO_MODIFIERS),
      ],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([[clear], [exactly('first')], [], [exactly('first')]]);
  });

  // The deleted golden table's row "marquee | 900,700 to 440,330"
  // (gestureGolden/create-marquee.json at 8e2c9434^): its scene, its box
  // dragged up and to the left, and the selection it recorded, in stacking
  // order; the locked and the hidden item are left out.
  it('selects what the box touches when it is dragged up and to the left of the press', () => {
    const group = {
      ...createGroupNode([
        createRectangleItem({ id: 'child-a', x: 300, y: 300, width: 100, height: 80 }),
        createEllipseItem({ id: 'child-b', x: 450, y: 320, width: 90, height: 90, rotation: 30 }),
      ], 'Group'),
      id: 'group',
    };
    const locked = createRectangleItem({ id: 'locked', x: 60, y: 60, width: 80, height: 80, locked: true });
    const hidden = createRectangleItem({ id: 'hidden', x: 160, y: 60, width: 80, height: 80, hidden: true });
    const ctx = ctxOf(goldenDocOf([group, locked, hidden, GOLDEN_PENTAGON, GOLDEN_STRAIGHT_LINE]), [], 1, 'select');
    const end = { x: 440, y: 330 };
    const results = playPure(ctx, [press(ctx, blankCanvas, { x: 900, y: 700 }, LEFT_PRESS), move(ctx, end, NO_MODIFIERS, 1), release(ctx, end, NO_MODIFIERS)], IDLE_STATE);
    expect(last(results).effects).toEqual([exactly('sib-ellipse', 'group', 'pentagon', 'straight-line')]);
  });

  it('applies the release point when the last move was missed', () => {
    const results = playPure(pair, marquee(pair, [{ x: 150, y: 120 }], { x: 240, y: 120 }), IDLE_STATE);
    expect(effectsOf(results)).toEqual([[clear], [exactly('first')], [exactly('first', 'second')]]);
  });

  it('keeps selecting a touched group as a whole after selecting it live', () => {
    const group = { ...createGroupNode([first, second], 'Poster Group'), id: 'group' };
    const loose = createRectangleItem({ id: 'loose', x: 100, y: 300, width: 80, height: 40 });
    const ctx = ctxOf(docOf([group, loose]), [], 1, 'select');
    const points = [
      { x: 150, y: 120 },
      // With the group selected its children become directly selectable; the
      // marquee does not drill into the group it is selecting.
      { x: 240, y: 120 },
      { x: 150, y: 120 },
      { x: 150, y: 320 },
    ];
    const results = playPure(ctx, marquee(ctx, points, { x: 150, y: 320 }), IDLE_STATE);
    expect(effectsOf(results)).toEqual([[clear], [exactly('group')], [], [], [exactly('group', 'loose')], [exactly('group', 'loose')]]);
  });

  it('clears a pending marquee without committing when the pointer never moves', () => {
    const empty = ctxOf(docOf([]), [], 1, 'select');
    const results = playPure(empty, [press(empty, blankCanvas, { x: 10, y: 10 }, LEFT_PRESS), release(empty, { x: 10, y: 10 }, NO_MODIFIERS)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[clear], []]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    expect(guidesOf(last(results).state)).toBe(NO_GUIDES);
  });

  // The stage's release and the window's reach step as the same release.
  it('clears a pending marquee on stage mouseup when the release stays inside the stage', () => {
    const empty = ctxOf(docOf([]), [], 1, 'select');
    const results = playPure(empty, [press(empty, blankCanvas, { x: 10, y: 10 }, LEFT_PRESS), release(empty, { x: 10, y: 10 }, NO_MODIFIERS)], IDLE_STATE);
    expect(effectsOf(results)[1]).toEqual([]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });
});
