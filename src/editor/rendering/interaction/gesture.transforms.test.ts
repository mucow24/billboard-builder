import { describe, expect, it } from 'vitest';

import { createLineItem, createPolygonItem, createRectangleItem } from '../../document/documentDefaults';
import type { CanvasItem } from '../../document/documentTypes';
import type { Point } from '../../geometry/transform2d';
import { ctxOf, docOf, effectsOf, last, LEFT_PRESS, move, playPure, press, release } from '../../../test/gestureTable';
import { guidesOf, IDLE_STATE } from './gesture';
import type { GestureContext, PressTarget } from './gestureTypes';
import { getShapeHandlePoints } from './solvers';
import { NO_MODIFIERS, type Modifiers } from './modifiers';

// The gesture machine's rows for one item's drags and handles (E9, ported
// from the hook test: each title is the old test's, H5, H6, H8 to H11, H20 to
// H22, H33, H39, H74 and H75 of the E9 ledger in
// docs/reviews/progress/pr-13b.md). The old tests began a body drag with
// `beginDrag`, which made no selection decision; a press on the selected item
// starts the same plain drag (pickup: false).

const SHIFT: Modifiers = { ...NO_MODIFIERS, shift: true };
const CTRL: Modifiers = { ...NO_MODIFIERS, ctrl: true };
const body = (itemId: string): PressTarget => ({ kind: 'item', itemId, nodeId: itemId });
const handleOf = (itemId: string, handle: Extract<PressTarget, { kind: 'handle' }>['handle']): PressTarget => ({
  kind: 'handle',
  owner: { itemId },
  handle,
});

const item = createRectangleItem({ id: 'item', x: 200, y: 120, width: 240, height: 120 });
const sibling = createRectangleItem({ id: 'sibling', x: 480, y: 120, width: 240, height: 120 });
const alone = ctxOf(docOf([item]), ['item'], 1, 'select');
const besideSibling = ctxOf(docOf([item, sibling]), ['item'], 1, 'select');

/** A press on the selected item's body at `from`, and a release at `to` with no move between. */
const pressRelease = (ctx: GestureContext, target: PressTarget, from: Point, to: Point) => [
  press(ctx, target, from, LEFT_PRESS),
  release(ctx, to, NO_MODIFIERS),
];

describe('step: one item dragged by its body', () => {
  it('commits drag geometry from the final pointer position', () => {
    const results = playPure(alone, pressRelease(alone, body('item'), { x: 300, y: 180 }, { x: 420, y: 210 }), IDLE_STATE);
    expect(effectsOf(results)).toEqual([[], [{ kind: 'update-item', itemId: 'item', changes: expect.objectContaining({ x: 320, y: 150 }) }]]);
  });

  // Section 6's release row: the window's mouseup inside the stage is a release like any other.
  it('commits an active drag on window mouseup even when the release stays inside the stage', () => {
    const results = playPure(alone, pressRelease(alone, body('item'), { x: 300, y: 180 }, { x: 420, y: 210 }), IDLE_STATE);
    expect(last(results).effects).toEqual([{ kind: 'update-item', itemId: 'item', changes: expect.objectContaining({ x: 320, y: 150 }) }]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  it('updates preview geometry and guides during drag mousemove', () => {
    const results = playPure(
      besideSibling,
      [press(besideSibling, body('item'), { x: 300, y: 180 }, LEFT_PRESS), move(besideSibling, { x: 584, y: 180 }, NO_MODIFIERS, 1)],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([[], []]);
    expect(last(results).state.gesture).toMatchObject({ kind: 'drag', previewItem: { x: 480 } });
    expect(guidesOf(last(results).state)).toEqual(expect.arrayContaining([expect.objectContaining({ orientation: 'vertical', position: 480 })]));
  });

  it('disables snapping while ctrl-dragging', () => {
    const results = playPure(
      besideSibling,
      [press(besideSibling, body('item'), { x: 300, y: 180 }, LEFT_PRESS), move(besideSibling, { x: 584, y: 180 }, CTRL, 1)],
      IDLE_STATE,
    );
    expect(last(results).state.gesture).toMatchObject({ kind: 'drag', previewItem: { x: 484 }, guides: [] });
  });

  it('locks drag motion to a dominant axis while shift is held', () => {
    const small = createRectangleItem({ id: 'small', x: 200, y: 120, width: 120, height: 80 });
    const ctx = ctxOf(docOf([small]), ['small'], 1, 'select');
    const results = playPure(ctx, [press(ctx, body('small'), { x: 220, y: 140 }, LEFT_PRESS), move(ctx, { x: 320, y: 200 }, SHIFT, 1)], IDLE_STATE);
    expect(last(results).state.gesture).toMatchObject({ kind: 'drag', axisLock: 'x', previewItem: { x: 300, y: 120 } });
  });
});

describe('step: one item resized or turned by its handles', () => {
  it('commits resize geometry using the solver output', () => {
    const ctx = ctxOf(docOf([item]), [], 1, 'select');
    const handlePoint = getShapeHandlePoints(item)['top-center'];
    const results = playPure(ctx, pressRelease(ctx, handleOf('item', 'top-center'), handlePoint, { x: handlePoint.x, y: item.y + 60 }), IDLE_STATE);
    expect(effectsOf(results)).toEqual([[], [{ kind: 'update-item', itemId: 'item', changes: expect.objectContaining({ y: 180, height: 60 }) }]]);
  });

  it('commits rotate geometry using the resolved preview box', () => {
    const ctx = ctxOf(docOf([item]), [], 1, 'select');
    const center = { x: item.x + item.width / 2, y: item.y + item.height / 2 };
    const results = playPure(ctx, pressRelease(ctx, handleOf('item', 'rotater'), { x: center.x, y: center.y - 100 }, { x: center.x + 100, y: center.y }), IDLE_STATE);
    const [commit] = last(results).effects;
    expect(commit.kind === 'update-item' && commit.changes.rotation).toBeCloseTo(90, 0);
  });

  it('turns the item the same with Ctrl held as without it', () => {
    const ctx = ctxOf(docOf([item]), ['item'], 1, 'select');
    const center = { x: item.x + item.width / 2, y: item.y + item.height / 2 };
    // From straight above the center to an angle of about 119 degrees, no multiple of 22.5.
    const turnWith = (mods: Modifiers) =>
      playPure(
        ctx,
        [
          press(ctx, handleOf('item', 'rotater'), { x: center.x, y: center.y - 100 }, { ...LEFT_PRESS, mods }),
          move(ctx, { x: center.x + 80, y: center.y + 45 }, mods, 1),
          release(ctx, { x: center.x + 80, y: center.y + 45 }, mods),
        ],
        IDLE_STATE,
      );
    const free = turnWith(NO_MODIFIERS);
    const [commit] = last(free).effects;
    if (commit.kind !== 'update-item' || commit.changes.rotation === undefined) throw new Error('Expected a committed rotation.');
    expect(commit.changes.rotation % 22.5).not.toBeCloseTo(0, 3);
    // The session records the keys it saw; what it draws and commits is the same.
    const held = turnWith(CTRL);
    expect(held[1].state.gesture).toMatchObject({ kind: 'rotate', modifiers: CTRL });
    const previewOf = (results: typeof free) => (results[1].state.gesture.kind === 'rotate' ? results[1].state.gesture.previewItem : null);
    expect(previewOf(held)).toEqual(previewOf(free));
    expect(previewOf(free)?.rotation).toBe(commit.changes.rotation);
    expect(effectsOf(held)).toEqual(effectsOf(free));
  });

  // The handles hand in the item as the Pixi scene last drew it, which can be
  // a render behind the document (a nudge, an undo).
  it('starts no handle gesture on an item that is no longer in the document', () => {
    const kept = createRectangleItem({ id: 'kept', x: 200, y: 120, width: 240, height: 120 });
    const gone = createRectangleItem({ id: 'gone', x: 500, y: 120, width: 240, height: 120 });
    const gonePolygon = createPolygonItem({ id: 'gone-polygon' });
    const ctx = ctxOf(docOf([kept]), [], 1, 'select');
    const handlePoint = getShapeHandlePoints(gone)['top-center'];
    const vertex = gonePolygon.vertices[0];
    const results = playPure(
      ctx,
      [
        press(ctx, handleOf('gone', 'top-center'), handlePoint, LEFT_PRESS),
        press(ctx, handleOf('gone', 'rotater'), { x: handlePoint.x, y: handlePoint.y - 100 }, LEFT_PRESS),
        press(ctx, { kind: 'vertex', itemId: 'gone-polygon', index: 0 }, vertex, LEFT_PRESS),
        press(ctx, { kind: 'edge', itemId: 'gone-polygon', index: 0 }, vertex, LEFT_PRESS),
        release(ctx, { x: handlePoint.x, y: handlePoint.y + 60 }, NO_MODIFIERS),
      ],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([[], [], [], [], []]);
    results.forEach((result) => expect(result.state.gesture).toEqual({ kind: 'idle' }));
  });

  it('starts a resize from the item as the document has it, not as the handle handed it in', () => {
    // As the scene last drew it: 20 pixels higher, before a nudge down.
    const drawn: CanvasItem = { ...item, y: 100 };
    const ctx = ctxOf(docOf([item]), [], 1, 'select');
    const pressedAt = getShapeHandlePoints(drawn)['top-center'];
    const results = playPure(ctx, pressRelease(ctx, handleOf('item', 'top-center'), pressedAt, { x: pressedAt.x, y: pressedAt.y + 40 }), IDLE_STATE);
    // The top edge follows the pointer by 40 from where the document has it
    // (120), and the bottom edge stays at the document's 240.
    expect(last(results).effects).toEqual([{ kind: 'update-item', itemId: 'item', changes: expect.objectContaining({ y: 160, height: 80 }) }]);
  });

  describe('single-item resize snapping', () => {
    // The right edge (180) is dragged to 297, 3 px short of the sibling's left edge (300).
    const small = createRectangleItem({ id: 'small', x: 100, y: 100, width: 80, height: 40 });
    const far = createRectangleItem({ id: 'far', x: 300, y: 300, width: 80, height: 40 });
    const ctx = ctxOf(docOf([small, far]), ['small'], 1, 'select');
    const handlePoint = getShapeHandlePoints(small)['middle-right'];
    const resizeTowardsSibling = (mods: Modifiers) =>
      last(playPure(ctx, [press(ctx, handleOf('small', 'middle-right'), handlePoint, LEFT_PRESS), move(ctx, { x: 297, y: handlePoint.y }, mods, 1)], IDLE_STATE)).state;

    it('snaps the dragged edge to a sibling and emits the guide', () => {
      const state = resizeTowardsSibling(NO_MODIFIERS);
      expect(state.gesture).toMatchObject({ kind: 'resize', previewItem: { width: 200 } });
      expect(guidesOf(state)).toEqual([{ orientation: 'vertical', position: 300 }]);
    });

    it('disables that snapping while ctrl is held', () => {
      const state = resizeTowardsSibling(CTRL);
      expect(state.gesture).toMatchObject({ kind: 'resize', previewItem: { width: 197 } });
      expect(guidesOf(state)).toEqual([]);
    });
  });
});

describe('step: a line and its points', () => {
  it('commits only the dragged line endpoint', () => {
    const line = createLineItem({ id: 'line', vertices: [{ x: 160, y: 160 }, { x: 400, y: 184 }] });
    const ctx = ctxOf(docOf([line]), [], 1, 'select');
    // A line's start handle is vertex 0 of its open polygon.
    const results = playPure(ctx, pressRelease(ctx, { kind: 'vertex', itemId: 'line', index: 0 }, line.vertices[0], { x: 240, y: 200 }), IDLE_STATE);
    expect(results[0].state.gesture.kind).toBe('polygon-vertex');
    expect(last(results).effects).toEqual([
      { kind: 'update-item', itemId: 'line', changes: expect.objectContaining({ vertices: [{ x: 240, y: 200 }, { x: 400, y: 184 }] }) },
    ]);
  });

  it('selects a tapped point of a bent line, and splits a line only when its "+" is dragged', () => {
    const straight = createLineItem({ id: 'straight', vertices: [{ x: 160, y: 160 }, { x: 400, y: 184 }] });
    const bent = createLineItem({ id: 'bent', vertices: [{ x: 160, y: 300 }, { x: 280, y: 380 }, { x: 400, y: 300 }] });
    const ctx = ctxOf(docOf([straight, bent]), [], 1, 'select');
    const plus = { x: 280, y: 172 };
    const results = playPure(
      ctx,
      [
        // A no-move click on a bent line's point selects it, like on a polygon.
        ...pressRelease(ctx, { kind: 'vertex', itemId: 'bent', index: 1 }, bent.vertices[1], bent.vertices[1]),
        // A tap on a straight line's "+" changes nothing: no point, no selection.
        ...pressRelease(ctx, { kind: 'edge', itemId: 'straight', index: 0 }, plus, plus),
        // Dragging the "+" out splits the line and bends it: the new vertex is selected.
        ...pressRelease(ctx, { kind: 'edge', itemId: 'straight', index: 0 }, plus, { x: 280, y: 240 }),
      ],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([
      [],
      [
        { kind: 'update-item', itemId: 'bent', changes: expect.objectContaining({ vertices: bent.vertices }) },
        { kind: 'select-vertex', selection: { itemId: 'bent', vertexIndex: 1 } },
      ],
      [],
      [],
      [],
      [
        { kind: 'update-item', itemId: 'straight', changes: expect.objectContaining({ vertices: [{ x: 160, y: 160 }, { x: 280, y: 240 }, { x: 400, y: 184 }] }) },
        { kind: 'select-vertex', selection: { itemId: 'straight', vertexIndex: 1 } },
      ],
    ]);
  });
});
