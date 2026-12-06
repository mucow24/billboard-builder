import { describe, expect, it } from 'vitest';

import { createRectangleItem } from '../../document/documentDefaults';
import type { CanvasItem } from '../../document/documentTypes';
import type { Point } from '../../geometry/transform2d';
import {
  cancel,
  ctxOf,
  docOf,
  effectsOf,
  last,
  move,
  NEW_ITEM_ID,
  play,
  playPure,
  press as pressOn,
  release,
  type PressInput,
} from '../../../test/gestureTable';
import { IDLE_STATE } from './gesture';
import type { GestureContext, GestureEffect, PressTarget } from './gestureTypes';
import type { InteractionSession } from './interactionSession';
import { NO_MODIFIERS, type Modifiers } from './modifiers';

// The gesture machine's rows for sessions and pending presses (E8a). Every
// gesture starts from a press, as in the editor (E9 deleted `begin`).

const CTRL: Modifiers = { ...NO_MODIFIERS, ctrl: true };
const CMD: Modifiers = { ...NO_MODIFIERS, command: true };
const NATIVELESS: PressInput = { button: 0, mods: NO_MODIFIERS, timeMs: 0, serial: 0 };
const SHIFT_PRESS: PressInput = { ...NATIVELESS, mods: { ...NO_MODIFIERS, shift: true } };

// The scene: a rectangle, a sibling 120 to its right, and one more item for multi-selections.

const rect = createRectangleItem({ id: 'rect', x: 300, y: 300, width: 200, height: 120 });
const sibling = createRectangleItem({ id: 'sibling', x: 620, y: 300, width: 100, height: 80 });
const other = createRectangleItem({ id: 'other', x: 100, y: 600, width: 80, height: 60 });
const doc = docOf([rect, sibling, other]);

const press = { x: 320, y: 330 };
const onRect: PressTarget = { kind: 'item', itemId: 'rect', nodeId: 'rect' };
const BLANK: PressTarget = { kind: 'canvas', surface: true };

/** A press on the rectangle: with it selected, its plain drag; unselected, a pickup that selects it. */
const pressRect = (ctx: GestureContext) => pressOn(ctx, onRect, press, NATIVELESS);
/** A Shift press on the selected rectangle: a pending click that toggles it, or drags it once past the slop. */
const shiftPressRect = (ctx: GestureContext) => pressOn(ctx, onRect, press, SHIFT_PRESS);
/** A press on blank canvas: it clears the selection and, under Select, starts a pending marquee. */
const pressBlank = (ctx: GestureContext, point: Point) => pressOn(ctx, BLANK, point, NATIVELESS);

// ---------------------------------------------------------------------------

describe('step: a press replaces what runs', () => {
  // Declared difference 1's pin, which was a `begin` row until E9 deleted `begin`.
  it('ends a pending click without its click: a handle press, then a release inside the slop, toggles nothing', () => {
    const ctx = ctxOf(doc, ['rect'], 1, 'select');
    const corner = { x: 500, y: 420 };
    const results = playPure(ctx, [
      shiftPressRect(ctx),
      pressOn(ctx, { kind: 'handle', owner: { itemId: 'rect' }, handle: 'bottom-right' }, corner, NATIVELESS),
      release(ctx, { x: corner.x + 1, y: corner.y }, NO_MODIFIERS),
    ], IDLE_STATE);
    expect(results[0].state.gesture.kind).toBe('pending-click');
    expect(results[1].state.gesture).toMatchObject({ kind: 'resize', itemId: 'rect' });
    expect(effectsOf(results).flat()).not.toContainEqual({ kind: 'toggle-select', nodeId: 'rect' });
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });
});

describe('step: release, one rule per gesture kind', () => {
  const ctx = ctxOf(doc, ['rect'], 1, 'select');

  it('commits a session resolved at the release point', () => {
    const results = playPure(ctx, [pressRect(ctx), release(ctx, { x: press.x + 40, y: press.y + 10 }, NO_MODIFIERS)], IDLE_STATE);
    expect(results[0].state.gesture).toMatchObject({ kind: 'drag', itemId: 'rect', pickup: false });
    expect(effectsOf(results)[1]).toEqual([
      { kind: 'update-item', itemId: 'rect', changes: expect.objectContaining({ x: 340, y: 310 }) },
    ]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  it('runs a pending click when the release stays inside the slop', () => {
    for (const point of [{ x: press.x + 2, y: press.y }]) {
      const results = playPure(ctx, [shiftPressRect(ctx), release(ctx, point, NO_MODIFIERS)], IDLE_STATE);
      expect(results[0].state.gesture).toMatchObject({ kind: 'pending-click', click: { kind: 'toggle', nodeId: 'rect' } });
      expect(effectsOf(results)[1]).toEqual([{ kind: 'toggle-select', nodeId: 'rect' }]);
      expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    }
  });

  it('selects the pressed node of a covered press, and forgets the drill source', () => {
    // A small item drawn over the selected rectangle, at the press.
    const cover = createRectangleItem({ id: 'cover', x: 310, y: 320, width: 40, height: 40 });
    const covered = ctxOf(docOf([rect, sibling, other, cover]), ['rect'], 1, 'select');
    const results = playPure(
      covered,
      [pressOn(covered, { kind: 'item', itemId: 'cover', nodeId: 'cover' }, press, NATIVELESS), release(covered, press, NO_MODIFIERS)],
      { ...IDLE_STATE, drilldownSource: 'item-hit' },
    );
    expect(results[0].state.gesture).toMatchObject({ kind: 'pending-click', click: { kind: 'select', nodeId: 'cover' }, dragOf: { nodeId: 'rect' } });
    expect(effectsOf(results)[1]).toEqual([
      { kind: 'select-vertex', selection: null },
      { kind: 'select', nodeId: 'cover' },
    ]);
    expect(last(results).state.drilldownSource).toBeNull();
  });

  it('commits the drag of a pending click released past the slop without a move', () => {
    const results = playPure(ctx, [shiftPressRect(ctx), release(ctx, { x: press.x + 40, y: press.y }, NO_MODIFIERS)], IDLE_STATE);
    expect(effectsOf(results)[1]).toEqual([
      { kind: 'update-item', itemId: 'rect', changes: expect.objectContaining({ x: 340, y: 300 }) },
    ]);
  });

  it('ends a pending marquee with nothing', () => {
    for (const point of [{ x: 50, y: 50 }]) {
      const results = playPure(ctx, [pressBlank(ctx, { x: 40, y: 40 }), release(ctx, point, NO_MODIFIERS)], IDLE_STATE);
      expect(results[0].state.gesture).toEqual({ kind: 'pending-marquee', start: { x: 40, y: 40 } });
      expect(effectsOf(results)[1]).toEqual([]);
      expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    }
  });

  it('returns the same state for a release with nothing held', () => {
    for (const point of [press]) {
      const [result] = play(ctx, [release(ctx, point, NO_MODIFIERS)], IDLE_STATE);
      expect(result.state).toBe(IDLE_STATE);
      expect(result.effects).toEqual([]);
    }
  });
});

describe('step: a lost release drops the gesture', () => {
  const ctx = ctxOf(doc, [], 1, 'select');

  it('commits nothing for a move with no button held, or a cancel', () => {
    const selected = ctxOf(doc, ['rect'], 1, 'select');
    for (const lost of [move(selected, { x: 500, y: 500 }, NO_MODIFIERS, 0), cancel]) {
      const results = playPure(selected, [pressRect(selected), move(selected, { x: 380, y: 340 }, NO_MODIFIERS, 1), lost], IDLE_STATE);
      expect(results[1].state.gesture.kind).toBe('drag');
      expect(effectsOf(results)[2]).toEqual([]);
      expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    }
  });

  it('keeps the selection a marquee has made: dropping it selects nothing more', () => {
    const results = playPure(ctx, [
      pressBlank(ctx, { x: 250, y: 250 }),
      move(ctx, { x: 520, y: 450 }, NO_MODIFIERS, 1),
      cancel,
    ], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[{ kind: 'select', nodeId: null }], [{ kind: 'select-exactly', nodeIds: ['rect'] }], []]);
  });

  // E9, ported from the hook test's 'a gesture whose release is lost' (H101,
  // H102): the stage's move and the window's reach step as the same move, a
  // drag of the selected item dropped by it; later buttonless moves and a
  // fresh click on blank canvas commit nothing at the cursor.
  for (const title of ['is cancelled by a stage move with no button held', 'is cancelled by a window move outside the stage with no button held']) {
    it(title, () => {
      const selected = ctxOf(doc, ['rect'], 1, 'select');
      const results = playPure(
        selected,
        [
          pressOn(selected, onRect, { x: 320, y: 330 }, NATIVELESS),
          move(selected, { x: 360, y: 350 }, NO_MODIFIERS, 1),
          move(selected, { x: 600, y: 540 }, NO_MODIFIERS, 0),
          move(selected, { x: 700, y: 600 }, NO_MODIFIERS, 0),
          pressOn(selected, BLANK, { x: 900, y: 900 }, NATIVELESS),
          release(selected, { x: 900, y: 900 }, NO_MODIFIERS),
        ],
        IDLE_STATE,
      );
      expect(results[1].state.gesture.kind).toBe('drag');
      expect(results[2].state.gesture).toEqual({ kind: 'idle' });
      expect(effectsOf(results)).toEqual([[], [], [], [], [{ kind: 'select', nodeId: null }], []]);
    });
  }

  it('returns the same state when nothing is held', () => {
    expect(play(ctx, [cancel], IDLE_STATE)[0].state).toBe(IDLE_STATE);
    expect(play(ctx, [move(ctx, press, NO_MODIFIERS, 0)], IDLE_STATE)[0].state).toBe(IDLE_STATE);
  });
});

describe('step: moves', () => {
  it('makes the marquee on the first move, and selects only when what it touches changes', () => {
    const ctx = ctxOf(doc, [], 1, 'select');
    const results = playPure(ctx, [
      pressBlank(ctx, { x: 250, y: 250 }),
      move(ctx, { x: 520, y: 450 }, NO_MODIFIERS, 1),
      { ctx: ctxOf(doc, ['rect'], 1, 'select') },
      move(ctxOf(doc, ['rect'], 1, 'select'), { x: 530, y: 460 }, NO_MODIFIERS, 1),
    ], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[{ kind: 'select', nodeId: null }], [{ kind: 'select-exactly', nodeIds: ['rect'] }], [], []]);
    expect(last(results).state.gesture).toMatchObject({ kind: 'marquee', pointerStart: { x: 250, y: 250 }, currentPointer: { x: 530, y: 460 } });
  });

  it('holds a pending click until the slop is left, then drags', () => {
    const ctx = ctxOf(doc, ['rect'], 1, 'select');
    const results = playPure(ctx, [
      shiftPressRect(ctx),
      move(ctx, { x: press.x + 2, y: press.y }, NO_MODIFIERS, 1),
      move(ctx, { x: press.x + 30, y: press.y }, NO_MODIFIERS, 1),
    ], IDLE_STATE);
    expect(results[0].state.gesture.kind).toBe('pending-click');
    expect(results[1].state).toBe(results[0].state);
    expect(last(results).state.gesture).toMatchObject({ kind: 'drag', itemId: 'rect', pickup: false });
  });

  it('leaves a pending click idle when its drag cannot be built (a locked item)', () => {
    const locked = { ...rect, locked: true };
    const lockedDoc = docOf([locked, sibling]);
    const ctx = ctxOf(lockedDoc, ['rect'], 1, 'select');
    const results = playPure(ctx, [shiftPressRect(ctx), move(ctx, { x: press.x + 30, y: press.y }, NO_MODIFIERS, 1)], IDLE_STATE);
    expect(results[0].state.gesture.kind).toBe('pending-click');
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    expect(effectsOf(results)).toEqual([[], []]);
  });

  it('builds the pending click drag from the editor at the slop exit: after an undo, the undone item moves', () => {
    const moved = { ...rect, x: 340 };
    const before = docOf([moved, sibling, other]);
    const undone = doc;
    const pair = ['rect', 'other'];
    const results = playPure(ctxOf(before, pair, 1, 'select'), [
      shiftPressRect(ctxOf(before, pair, 1, 'select')),
      { ctx: ctxOf(undone, pair, 1, 'select') },
      move(ctxOf(undone, pair, 1, 'select'), { x: press.x + 30, y: press.y }, NO_MODIFIERS, 1),
      release(ctxOf(undone, pair, 1, 'select'), { x: press.x + 30, y: press.y }, NO_MODIFIERS),
    ], IDLE_STATE);
    expect(results[0].state.gesture.kind).toBe('pending-click');
    expect(effectsOf(results)[3]).toEqual([
      {
        kind: 'update-items',
        updates: [
          { itemId: 'rect', changes: expect.objectContaining({ x: 330 }) },
          { itemId: 'other', changes: expect.objectContaining({ x: 130 }) },
        ],
      },
    ]);
  });

  // B56: the one selected item, which the drag took from the press until now.
  it('builds the pending click drag of the one selected item from the editor at the slop exit: after an undo, the undone item moves', () => {
    const moved = { ...rect, x: 340 };
    const before = docOf([moved, sibling, other]);
    const results = playPure(ctxOf(before, ['rect'], 1, 'select'), [
      shiftPressRect(ctxOf(before, ['rect'], 1, 'select')),
      { ctx: ctxOf(doc, ['rect'], 1, 'select') },
      move(ctxOf(doc, ['rect'], 1, 'select'), { x: press.x + 30, y: press.y }, NO_MODIFIERS, 1),
      release(ctxOf(doc, ['rect'], 1, 'select'), { x: press.x + 30, y: press.y }, NO_MODIFIERS),
    ], IDLE_STATE);
    expect(results[0].state.gesture.kind).toBe('pending-click');
    expect(effectsOf(results)[3]).toEqual([
      { kind: 'update-item', itemId: 'rect', changes: expect.objectContaining({ x: 330 }) },
    ]);
  });
});

describe('step: the pickup rule', () => {
  // The rectangle unselected: the press picks it up.
  const ctx = ctxOf(doc, [], 1, 'select');
  const far = { x: press.x + 113, y: press.y - 6 };

  it('changes nothing for a move inside the slop, keys included: the release resolves with no key', () => {
    const results = playPure(ctx, [pressRect(ctx), move(ctx, { x: press.x + 1, y: press.y }, CTRL, 1), release(ctx, far, NO_MODIFIERS)], IDLE_STATE);
    expect(results[0].state.gesture).toMatchObject({ kind: 'drag', itemId: 'rect', pickup: true });
    expect(results[1].state.gesture).toBe(results[0].state.gesture);
    const withoutTheMove = play(ctx, [pressRect(ctx), release(ctx, far, NO_MODIFIERS)], IDLE_STATE);
    expect(effectsOf(results)[2]).toEqual(last(withoutTheMove).effects);
  });

  it('stores the keys of a move outside the slop, and the release resolves with them', () => {
    const snapped = last(play(ctx, [pressRect(ctx), release(ctx, far, NO_MODIFIERS)], IDLE_STATE)).effects;
    const results = playPure(ctx, [pressRect(ctx), move(ctx, { x: press.x + 40, y: press.y }, CTRL, 1), release(ctx, far, NO_MODIFIERS)], IDLE_STATE);
    // Ctrl, stored by the move, turns snapping off at the release.
    expect(effectsOf(results)[2]).toEqual([
      { kind: 'update-item', itemId: 'rect', changes: expect.objectContaining({ x: 413, y: 294 }) },
    ]);
    expect(effectsOf(results)[2]).not.toEqual(snapped);
  });

  it('turns snapping off with Cmd on macOS as with Ctrl: the same commit (B1)', () => {
    const withCtrl = play(ctx, [pressRect(ctx), move(ctx, { x: press.x + 40, y: press.y }, CTRL, 1), release(ctx, far, NO_MODIFIERS)], IDLE_STATE);
    const results = playPure(ctx, [pressRect(ctx), move(ctx, { x: press.x + 40, y: press.y }, CMD, 1), release(ctx, far, NO_MODIFIERS)], IDLE_STATE);
    expect(effectsOf(results)[2]).toEqual(last(withCtrl).effects);
  });

  it('resolves a plain drag inside the slop, storing the keys', () => {
    const selected = ctxOf(doc, ['rect'], 1, 'select');
    const results = playPure(selected, [pressRect(selected), move(selected, { x: press.x + 1, y: press.y }, CTRL, 1)], IDLE_STATE);
    expect(last(results).state.gesture).toMatchObject({ kind: 'drag', pickup: false, modifiers: CTRL });
  });
});

describe('step: commits', () => {
  it('adds a created item under the id minted at its press', () => {
    const ctx = ctxOf(doc, [], 1, 'rectangle');
    const results = playPure(ctx, [pressBlank(ctx, { x: 40, y: 40 }), move(ctx, { x: 140, y: 120 }, NO_MODIFIERS, 1), release(ctx, { x: 140, y: 120 }, NO_MODIFIERS)], IDLE_STATE);
    const [added, tool] = effectsOf(results)[2] as GestureEffect[];
    expect(added).toMatchObject({ kind: 'add-item', item: { id: NEW_ITEM_ID, kind: 'rectangle' } });
    expect(tool).toEqual({ kind: 'set-tool', tool: 'select' });
    const preview = (results[1].state.gesture as Extract<InteractionSession, { kind: 'create' }>).previewItem;
    expect(preview?.id).toBe(NEW_ITEM_ID);
  });

  it('fits the frame to the moved items once the document holds them', () => {
    const ctx = ctxOf(doc, ['rect', 'other'], 1, 'select');
    const results = playPure(ctx, [pressRect(ctx), move(ctx, { x: 360, y: 330 }, CTRL, 1), release(ctx, { x: 360, y: 330 }, NO_MODIFIERS)], IDLE_STATE);
    expect(results[0].state.gesture).toMatchObject({
      kind: 'group-drag',
      bounds: { x: 100, y: 300, width: 400, height: 360 },
      frameRotation: 0,
    });
    const [update] = effectsOf(results)[2] as GestureEffect[];
    if (update.kind !== 'update-items') throw new Error('Expected the group commit.');
    // The store applies the commit, and the rerender follows the document.
    const committed = docOf(doc.nodes.map((node) => {
      const changes = update.updates.find((entry) => entry.itemId === node.id)?.changes;
      return { ...node, ...changes } as CanvasItem;
    }));
    const [followed] = play(ctxOf(committed, ['rect', 'other'], 1, 'select'), [{ ctx: ctxOf(committed, ['rect', 'other'], 1, 'select') }], last(results).state);
    expect(followed.state.frame).toMatchObject({
      frame: { bounds: { x: 140, y: 300, width: 400, height: 360 }, rotation: 0 },
      awaitsCommit: false,
    });
  });

  it('selects all a marquee touches at its release, even when the selection already matches', () => {
    const ctx = ctxOf(doc, ['rect'], 1, 'select');
    // The move selects the rectangle; the release selects it again.
    const results = playPure(ctx, [pressBlank(ctx, { x: 250, y: 250 }), move(ctx, { x: 520, y: 450 }, NO_MODIFIERS, 1), release(ctx, { x: 520, y: 450 }, NO_MODIFIERS)], IDLE_STATE);
    expect(effectsOf(results)[1]).toEqual([{ kind: 'select-exactly', nodeIds: ['rect'] }]);
    expect(effectsOf(results)[2]).toEqual([{ kind: 'select-exactly', nodeIds: ['rect'] }]);
  });
});
