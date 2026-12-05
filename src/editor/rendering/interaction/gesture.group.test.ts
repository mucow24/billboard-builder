import { describe, expect, it } from 'vitest';

import { createEllipseItem, createPolygonItem, createRectangleItem, createTextItem } from '../../document/documentDefaults';
import type { CanvasItem, ProjectDocument } from '../../document/documentTypes';
import { rotatePoint, type Point } from '../../geometry/transform2d';
import { ctxOf, docOf, documentAfter, drawnOf, effectsOf, GOLDEN_VARIANTS, goldenDocOf, goldenGesture, goldenImage, goldenResultOf, last, move, playPure, press, release, type PressInput } from '../../../test/gestureTable';
import { getGroupResizePointer } from './createSession';
import { guidesOf, IDLE_STATE } from './gesture';
import type { GestureContext, GestureEffect, GestureState, PressTarget } from './gestureTypes';
import { NO_MODIFIERS, type Modifiers } from './modifiers';
import { currentSelectionSetSignature, selectionItemRotations, selectionOutline } from './selectionFrame';
import { getSelectionFrameForRotation, getSelectionRenderBounds } from './selectionGeometry';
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

// Rows of the deleted golden table (gestureGolden/groups.json at 8e2c9434^),
// each titled with its recorded label: one of its selections among its
// siblings on its stage, upright with its own frame (f0) or turned 30 degrees
// about the frame's center with the frame turned too (f30); a press 30, 20
// into the frame for a drag, 2, -1 off a frame handle for a resize, or on the
// rotater 50 above the frame; and the items' boxes and guides it recorded
// (x, y, width, height, rotation). A turned frame snaps by its box on a drag
// and not at all on a resize; Ctrl changes nothing in a turn.
describe('step: the golden table\'s recorded gestures of a multi-selection', () => {
  const sets: Record<string, CanvasItem[]> = {
    'rect+text': [
      createRectangleItem({ id: 'g-rect', x: 300, y: 300, width: 200, height: 120 }),
      createTextItem({ id: 'g-text', x: 540, y: 330, width: 180, height: 96, text: 'Golden group text' }),
    ],
    'rect+image+polygon': [
      createRectangleItem({ id: 'g-rect', x: 300, y: 300, width: 160, height: 100 }),
      goldenImage('g-image', true, 0),
      createPolygonItem({ id: 'g-polygon', vertices: [{ x: 520, y: 300 }, { x: 600, y: 330 }, { x: 560, y: 420 }] }),
    ],
    'turned pair': [
      createRectangleItem({ id: 'g-rect', x: 300, y: 300, width: 160, height: 100, rotation: 30 }),
      createEllipseItem({ id: 'g-ellipse', x: 520, y: 360, width: 120, height: 80, rotation: 30 }),
    ],
  };
  /** The selection named '<set> f0' or '<set> f30' at `zoom`, and the state that holds its frame. */
  function selectionOf(name: string, zoom: number): { ctx: GestureContext; from: GestureState; frameBounds: typeof bounds } {
    const upright = sets[name.slice(0, name.lastIndexOf(' '))];
    const turn = name.endsWith('f30') ? 30 : 0;
    const uprightBounds = getSelectionRenderBounds(upright);
    if (!uprightBounds) throw new Error(`No bounds for ${name}.`);
    const pivot = { x: uprightBounds.x + uprightBounds.width / 2, y: uprightBounds.y + uprightBounds.height / 2 };
    // The table's turn (polygons are not turned here): the top-left corner about the pivot, and the rotation.
    const items = upright.map((item) => (turn ? { ...item, ...rotatePoint({ x: item.x, y: item.y }, pivot, turn), rotation: item.rotation + turn } : item));
    const ids = items.map((item) => item.id);
    const frame = { frame: { bounds: uprightBounds, rotation: turn }, selectionSignature: currentSelectionSetSignature(ids), outline: selectionOutline(items), itemRotations: selectionItemRotations(items), awaitsCommit: false };
    return { ctx: ctxOf(goldenDocOf(items), ids, zoom, 'select'), from: turn ? { ...IDLE_STATE, frame } : IDLE_STATE, frameBounds: uprightBounds };
  }
  const V = (position: number) => ({ orientation: 'vertical', position });
  const H = (position: number) => ({ orientation: 'horizontal', position });
  const rows: Array<[string, string, ResizeHandle | 'body' | 'rotater', string, Array<[string, number, number, number, number, number | null]>, object[]]> = [
    ['group-drag | rect+text f0 | z0.28 | snap', 'rect+text f0', 'body', 'z0.28', [['g-rect', 410, 274, 200, 120, 0], ['g-text', 650, 304, 180, 96, 0]], [V(620), H(400)]],
    ['group-drag | rect+text f0 | z8 | snap', 'rect+text f0', 'body', 'z8', [['g-rect', 413, 294, 200, 120, 0], ['g-text', 653, 324, 180, 96, 0]], []],
    ['group-drag | turned pair f30 | z0.28 | snap', 'turned pair f30', 'body', 'z0.28', [['g-rect', 474.474411167, 247.057713659, 160, 100, 60], ['g-ellipse', 635, 409.019237886, 120, 80, 60]], [V(695), H(400)]],
    ['group-drag | turned pair f30 | z1 | snap', 'turned pair f30', 'body', 'z1', [['g-rect', 474.474411167, 238.198729811, 160, 100, 60], ['g-ellipse', 635, 400.160254038, 120, 80, 60]], [V(695)]],
    ['group-drag | turned pair f30 | z8 | snap', 'turned pair f30', 'body', 'z8', [['g-rect', 478.669872981, 238.198729811, 160, 100, 60], ['g-ellipse', 639.195461814, 400.160254038, 120, 80, 60]], []],
    ['group-resize | rect+image+polygon f0 | middle-right | z0.28', 'rect+image+polygon f0', 'middle-right', 'z0.28',
      [['g-rect', 300, 295, 170.666666667, 106.666666667, 0], ['g-image', 300, 295, 213.333333333, 160, 0], ['g-polygon', 534.666666667, 295, 85.333333333, 128, null]], [V(620)]],
    ['group-resize | rect+image+polygon f0 | middle-right | z1', 'rect+image+polygon f0', 'middle-right', 'z1',
      [['g-rect', 300, 290.75, 179.733333333, 112.333333333, 0], ['g-image', 300, 290.75, 224.666666667, 168.5, 0], ['g-polygon', 547.133333333, 290.75, 89.866666667, 134.8, null]], []],
    ['group-resize | rect+image+polygon f0 | bottom-center | z1', 'rect+image+polygon f0', 'bottom-center', 'z1',
      [['g-rect', 270, 300, 192, 120, 0], ['g-image', 270, 300, 240, 180, 0], ['g-polygon', 534, 300, 96, 144, null]], [H(480)]],
    ['group-resize | rect+image+polygon f0 | bottom-center | z8', 'rect+image+polygon f0', 'bottom-center', 'z8',
      [['g-rect', 277, 300, 184.533333333, 115.333333333, 0], ['g-image', 277, 300, 230.666666667, 173, 0], ['g-polygon', 530.733333333, 300, 92.266666667, 138.4, null]], []],
    ['group-resize | turned pair f30 | middle-right | z0.28', 'turned pair f30', 'middle-right', 'z0.28',
      [['g-rect', 368.263982496, 242.856565563, 174.160838925, 103.034681292, 57.34488275], ['g-ellipse', 551.465728256, 418.478149911, 130.620629194, 82.427745033, 57.34488275]], []],
    ['group-resize | turned pair f30 | middle-right | ctrl z1', 'turned pair f30', 'middle-right', 'ctrl z1',
      [['g-rect', 368.263982496, 242.856565563, 174.160838925, 103.034681292, 57.34488275], ['g-ellipse', 551.465728256, 418.478149911, 130.620629194, 82.427745033, 57.34488275]], []],
    ['group-rotate | rect+text f0 | free | a', 'rect+text f0', 'rotater', 'z1',
      [['g-rect', 421.996008799, 162.190892804, 200, 120, 49.635463427], ['g-text', 554.573450089, 364.48578167, 180, 96, 49.635463427]], []],
    ['group-rotate | rect+text f0 | ctrl | a', 'rect+text f0', 'rotater', 'ctrl z1',
      [['g-rect', 421.996008799, 162.190892804, 200, 120, 49.635463427], ['g-text', 554.573450089, 364.48578167, 180, 96, 49.635463427]], []],
  ];

  it.each(rows)('%s', (_label, selection, part, variant, boxes, guides) => {
    const { zoom, mods } = GOLDEN_VARIANTS[variant];
    const { ctx, from, frameBounds } = selectionOf(selection, zoom);
    const pivot = { x: frameBounds.x + frameBounds.width / 2, y: frameBounds.y + frameBounds.height / 2 };
    let gesture: [PressTarget, Point, Point];
    if (part === 'body') {
      gesture = [{ kind: 'item', itemId: ctx.selectedNodeIds[0], nodeId: ctx.selectedNodeIds[0] }, { x: frameBounds.x + 30, y: frameBounds.y + 20 }, { x: 113, y: -6 }];
    } else if (part === 'rotater') {
      gesture = [frameHandle('rotater'), { x: pivot.x, y: frameBounds.y - 50 }, { x: 80, y: 45 }];
    } else {
      const handleAt = rotatePoint(getGroupResizePointer(frameBounds, part, frameBounds), pivot, from.frame?.frame.rotation ?? 0);
      gesture = [frameHandle(part), { x: handleAt.x + 2, y: handleAt.y - 1 }, { x: 37, y: 23 }];
    }
    const result = goldenResultOf(playPure(ctx, goldenGesture(ctx, ...gesture, mods), from));
    expect(result.guides).toEqual(guides);
    const [effect] = result.effects as GestureEffect[];
    if (effect.kind !== 'update-items') throw new Error('Expected an update-items effect.');
    expect(effect.updates.map(({ itemId, changes: c }) => [itemId, c.x, c.y, c.width, c.height, c.rotation ?? null])).toEqual(boxes);
  });
});
