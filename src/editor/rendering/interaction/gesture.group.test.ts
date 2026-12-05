import { describe, expect, it } from 'vitest';

import { createRectangleItem } from '../../document/documentDefaults';
import type { CanvasItem, ProjectDocument } from '../../document/documentTypes';
import { rotatePoint, type Point } from '../../geometry/transform2d';
import { ctxOf, docOf, documentAfter, drawnOf, effectsOf, last, move, playPure, press, release, type PressInput } from '../../../test/gestureTable';
import { guidesOf, IDLE_STATE } from './gesture';
import type { GestureContext, GestureState, PressTarget } from './gestureTypes';
import { NO_MODIFIERS, type Modifiers } from './modifiers';
import { getSelectionFrameForRotation } from './selectionGeometry';
import type { ResizeHandle } from '../../geometry/handles';

// The gesture machine's rows for a multi-selection: its frame through a
// rotation, an undo and a reselection, and its drags and resizes (E9, ported
// from the hook test: each title is the old test's, H12 to H17, H19 and H70
// to H73 of the E9 ledger in docs/reviews/progress/pr-13b.md). The hook's
// renderedSelectionFrame and renderedGroupBounds are read through the same
// pure function, drawnOf. A `{ ctx }` entry is the store writing the commit
// (or an undo) and the editor rendering again.

const CTRL: Modifiers = { ...NO_MODIFIERS, ctrl: true };
const plain: PressInput = { button: 0, mods: NO_MODIFIERS, timeMs: 0, serial: 0 };
const frameHandle = (handle: ResizeHandle | 'rotater'): PressTarget => ({ kind: 'handle', owner: 'selection', handle });

const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
const pairDoc = docOf([first, second]);
const pairIds = ['first', 'second'];
const pair = ctxOf(pairDoc, pairIds, 1, 'select');
// The pair's upright frame: (100, 100) to (300, 140).
const bounds = { x: 100, y: 100, width: 200, height: 40 };
const center = { x: 200, y: 120 };

/** Turns the selection by 90 degrees with its rotater and returns the results and the turned document. */
function turnPair(ctx: GestureContext) {
  const results = playPure(
    ctx,
    [press(ctx, frameHandle('rotater'), { x: center.x, y: center.y - 100 }, plain), release(ctx, { x: center.x + 100, y: center.y }, NO_MODIFIERS)],
    IDLE_STATE,
  );
  return { turned: last(results).state, turnedDoc: documentAfter(ctx.document, last(results).effects) };
}

const frameOf = (state: GestureState, ctx: GestureContext) => drawnOf(state, ctx).renderedSelectionFrame;

/** Moves a point from one frame to the same place in another, as the frame's corners map. */
function mapPointBetweenFrames(point: Point, fromFrame: { bounds: typeof bounds; rotation: number }, toFrame: { bounds: typeof bounds; rotation: number }) {
  const fromCenter = { x: fromFrame.bounds.x + fromFrame.bounds.width / 2, y: fromFrame.bounds.y + fromFrame.bounds.height / 2 };
  const toCenter = { x: toFrame.bounds.x + toFrame.bounds.width / 2, y: toFrame.bounds.y + toFrame.bounds.height / 2 };
  const local = rotatePoint(point, fromCenter, -fromFrame.rotation);
  const normalized = {
    x: (local.x - fromFrame.bounds.x) / Math.max(fromFrame.bounds.width, 1),
    y: (local.y - fromFrame.bounds.y) / Math.max(fromFrame.bounds.height, 1),
  };
  return rotatePoint({ x: toFrame.bounds.x + normalized.x * toFrame.bounds.width, y: toFrame.bounds.y + normalized.y * toFrame.bounds.height }, toCenter, toFrame.rotation);
}

const withDoc = (document: ProjectDocument, selectedNodeIds: string[]) => ctxOf(document, selectedNodeIds, 1, 'select');

describe('step: a multi-selection\'s frame', () => {
  it('preserves the rotated group selection frame after commit', () => {
    const { turned, turnedDoc } = turnPair(pair);
    const after = withDoc(turnedDoc, pairIds);
    const [refit] = playPure(pair, [{ ctx: after }], turned);
    expect(frameOf(refit.state, after)?.rotation).toBeCloseTo(90, 0);
  });

  it('turns the selection frame back upright when the group rotation is undone, and forward on redo', () => {
    const { turned, turnedDoc } = turnPair(pair);
    const redone = withDoc(turnedDoc, pairIds);
    const results = playPure(
      pair,
      [
        { ctx: redone },
        // Undo: the same items are selected and are upright again.
        { ctx: pair },
        // A resize now goes through the upright frame.
        press(pair, frameHandle('middle-right'), { x: 300, y: 120 }, plain),
        release(pair, { x: 300, y: 120 }, NO_MODIFIERS),
        // Redo: the frame turns with the items again.
        { ctx: redone },
      ],
      turned,
    );
    expect(frameOf(results[0].state, redone)?.rotation).toBeCloseTo(90, 6);
    expect(frameOf(results[1].state, pair)).toEqual({ bounds, rotation: 0 });
    expect(results[2].state.gesture).toMatchObject({ kind: 'group-resize', frameRotation: 0 });
    expect(frameOf(last(results).state, redone)?.rotation).toBeCloseTo(90, 6);
  });

  it('starts a second group rotation from the committed rotated frame', () => {
    const { turned, turnedDoc } = turnPair(pair);
    const after = withDoc(turnedDoc, pairIds);
    const results = playPure(pair, [{ ctx: after }, press(after, frameHandle('rotater'), { x: center.x + 100, y: center.y }, plain)], turned);
    const gesture = last(results).state.gesture;
    expect(gesture.kind).toBe('group-rotate');
    if (gesture.kind !== 'group-rotate') return;
    expect(gesture.frameRotation).toBeCloseTo(90, 0);
    expect(gesture.bounds).toEqual(bounds);
  });

  it('gives a different multi-selection an upright frame after a rotated one', () => {
    const third = createRectangleItem({ id: 'third', x: 100, y: 400, width: 200, height: 50 });
    const fourth = createRectangleItem({ id: 'fourth', x: 100, y: 500, width: 200, height: 50 });
    const four = withDoc(docOf([first, second, third, fourth]), pairIds);
    const { turned, turnedDoc } = turnPair(four);
    const sameSelection = withDoc(turnedDoc, pairIds);
    const otherSelection = withDoc(turnedDoc, ['third', 'fourth']);
    const results = playPure(
      four,
      [{ ctx: sameSelection }, { ctx: otherSelection }, press(otherSelection, frameHandle('middle-right'), { x: 300, y: 475 }, plain)],
      turned,
    );
    expect(frameOf(results[0].state, sameSelection)?.rotation).toBeCloseTo(90, 0);
    const upright = { bounds: { x: 100, y: 400, width: 200, height: 150 }, rotation: 0 };
    // The first render with the other selection draws the state from before
    // its context-changed, which still holds the pair's turned frame: drawn for
    // the other selection, it is upright all the same.
    expect(frameOf(results[0].state, otherSelection)).toEqual(upright);
    // And so is the state context-changed leaves.
    expect(frameOf(results[1].state, otherSelection)).toEqual(upright);
    // A resize of the new selection goes through that upright frame.
    expect(last(results).state.gesture).toMatchObject({ kind: 'group-resize', frameRotation: 0 });
  });

  it('turns the selection the same with Ctrl held as without it', () => {
    // From straight above the center to an angle of about 119 degrees, no multiple of 22.5.
    const turnWith = (mods: Modifiers) =>
      playPure(
        pair,
        [
          press(pair, frameHandle('rotater'), { x: center.x, y: center.y - 100 }, { ...plain, mods }),
          move(pair, { x: center.x + 80, y: center.y + 45 }, mods, 1),
          release(pair, { x: center.x + 80, y: center.y + 45 }, mods),
        ],
        IDLE_STATE,
      );
    const free = turnWith(NO_MODIFIERS);
    const rotations = (documentAfter(pairDoc, last(free).effects).nodes as CanvasItem[]).map((item) => item.rotation);
    expect(rotations).toHaveLength(2);
    rotations.forEach((angle) => expect(angle % 22.5).not.toBeCloseTo(0, 3));
    // The session records the keys it saw; what it draws and commits is the same.
    const held = turnWith(CTRL);
    expect(held[1].state.gesture).toMatchObject({ kind: 'group-rotate', modifiers: CTRL });
    const previewsOf = (results: typeof free) => (results[1].state.gesture.kind === 'group-rotate' ? results[1].state.gesture.previewItems : null);
    expect(previewsOf(held)).toEqual(previewsOf(free));
    expect(previewsOf(free)?.map((item) => item.rotation)).toEqual(rotations);
    expect(effectsOf(held)).toEqual(effectsOf(free));
  });

  it('keeps the rotated frame when the same items are selected again in another order', () => {
    const { turned, turnedDoc } = turnPair(pair);
    const reordered = withDoc(turnedDoc, ['second', 'first']);
    const [refit] = playPure(pair, [{ ctx: reordered }], turned);
    expect(frameOf(refit.state, reordered)?.rotation).toBeCloseTo(90, 0);
  });

  it('resizes a rotated group using the rotated frame axes', () => {
    const { turned, turnedDoc } = turnPair(pair);
    const after = withDoc(turnedDoc, pairIds);
    const turnedItems = turnedDoc.nodes as CanvasItem[];
    const grab = { x: center.x, y: center.y + bounds.width / 2 };
    const results = playPure(
      pair,
      [{ ctx: after }, press(after, frameHandle('middle-right'), grab, plain), move(after, { x: grab.x, y: grab.y + 80 }, NO_MODIFIERS, 1)],
      turned,
    );
    const rotatedFrame = frameOf(results[0].state, after);
    if (!rotatedFrame) throw new Error('Expected a committed rotated selection frame.');
    expect(rotatedFrame.rotation).toBeCloseTo(90, 0);
    const gesture = last(results).state.gesture;
    if (gesture.kind !== 'group-resize') throw new Error('Expected a group-resize session.');
    const resizedFrame = getSelectionFrameForRotation(gesture.previewItems, rotatedFrame.rotation, {
      x: rotatedFrame.bounds.x + rotatedFrame.bounds.width / 2,
      y: rotatedFrame.bounds.y + rotatedFrame.bounds.height / 2,
    });
    if (!resizedFrame) throw new Error('Expected a resized selection frame.');
    gesture.previewItems.forEach((item, index) => {
      const expected = mapPointBetweenFrames({ x: turnedItems[index].x, y: turnedItems[index].y }, rotatedFrame, resizedFrame);
      expect(item.x).toBeCloseTo(expected.x, 5);
      expect(item.y).toBeCloseTo(expected.y, 5);
    });
  });

  it('preserves the logical rotated group frame after a resize commit', () => {
    const { turned, turnedDoc } = turnPair(pair);
    const after = withDoc(turnedDoc, pairIds);
    const grab = { x: center.x, y: center.y + bounds.width / 2 };
    const resizing = playPure(pair, [{ ctx: after }, press(after, frameHandle('middle-right'), grab, plain), release(after, { x: grab.x, y: grab.y + 80 }, NO_MODIFIERS)], turned);
    const resizedDoc = documentAfter(turnedDoc, last(resizing).effects);
    const resized = withDoc(resizedDoc, pairIds);
    const [refit] = playPure(pair, [{ ctx: resized }], last(resizing).state);
    expect(frameOf(refit.state, resized)).toEqual(getSelectionFrameForRotation(resizedDoc.nodes as CanvasItem[], 90, center));
  });
});

describe('step: a multi-selection dragged and resized near a snap line', () => {
  // A user drags a selection by one of its items; the canvas's left edge, x = 0, is the snap line.
  const dragTo = (mods: Modifiers) =>
    playPure(pair, [press(pair, { kind: 'item', itemId: 'first', nodeId: 'first' }, { x: 140, y: 120 }, plain), move(pair, { x: 44, y: 120 }, mods, 1)], IDLE_STATE);

  it('snaps group drag previews and emits guides', () => {
    const results = dragTo(NO_MODIFIERS);
    expect(effectsOf(results)).toEqual([[], []]);
    const state = last(results).state;
    expect(state.gesture).toMatchObject({ kind: 'group-drag', currentPointer: { x: 40, y: 120 } });
    expect(guidesOf(state)).toEqual([expect.objectContaining({ orientation: 'vertical', position: 0 })]);
    expect(drawnOf(state, pair).renderedGroupBounds).toMatchObject({ x: 0, y: 100, width: 200, height: 40 });
  });

  it('disables group drag snapping while ctrl is held', () => {
    const state = last(dragTo(CTRL)).state;
    expect(state.gesture).toMatchObject({ kind: 'group-drag', currentPointer: { x: 44, y: 120 } });
    expect(guidesOf(state)).toEqual([]);
    expect(drawnOf(state, pair).renderedGroupBounds).toMatchObject({ x: 4, y: 100, width: 200, height: 40 });
  });

  // A sibling's left edge, x = 366, is the snap line.
  const sibling = createRectangleItem({ id: 'sibling', x: 366, y: 260, width: 80, height: 40 });
  const three = withDoc(docOf([first, second, sibling]), pairIds);
  const resizeTo = (mods: Modifiers) =>
    last(playPure(three, [press(three, frameHandle('middle-right'), { x: 300, y: 120 }, plain), move(three, { x: 360, y: 120 }, mods, 1)], IDLE_STATE)).state;

  it('snaps unrotated group resize previews and emits guides', () => {
    const state = resizeTo(NO_MODIFIERS);
    expect(state.gesture).toMatchObject({ kind: 'group-resize', currentPointer: { x: 366, y: 120 } });
    expect(guidesOf(state)).toEqual([expect.objectContaining({ orientation: 'vertical', position: 366 })]);
    expect(drawnOf(state, three).renderedGroupBounds).toMatchObject({ x: 100, y: 100, width: 266, height: 40 });
  });

  it('disables unrotated group resize snapping while ctrl is held', () => {
    const state = resizeTo(CTRL);
    expect(state.gesture).toMatchObject({ kind: 'group-resize', currentPointer: { x: 360, y: 120 } });
    expect(guidesOf(state)).toEqual([]);
    expect(drawnOf(state, three).renderedGroupBounds).toMatchObject({ x: 100, y: 100, width: 260, height: 40 });
  });
});
