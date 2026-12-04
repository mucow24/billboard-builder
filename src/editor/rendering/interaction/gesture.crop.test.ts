import { describe, expect, it } from 'vitest';

import { createImageItem, createRectangleItem } from '../../document/documentDefaults';
import type { ImageCanvasItem } from '../../document/documentTypes';
import type { Point } from '../../geometry/transform2d';
import {
  begin,
  cancel,
  cropCommit,
  itemDoublePress,
  ctxOf,
  docOf,
  effectsOf,
  escape,
  last,
  move,
  play,
  playPure,
  release,
  snapOf,
} from '../../../test/gestureTable';
import { beginCropDrag, cancelCropDrag, cropCommitChanges, resolveCropDrag, startCropMode, type CropDrag } from './cropDrag';
import { IDLE_STATE } from './gesture';
import type { GestureContext, GestureState } from './gestureTypes';
import { buildImagePreviewItem } from './imageCropGeometry';
import { getShapeHandlePoints } from './interactionGeometry';
import { createDragSession } from './interactionSession';
import { NO_MODIFIERS, type Modifiers } from './modifiers';
import { getItemAABB } from './selectionGeometry';

// The gesture machine's rows for crop mode and its drags (E8b).

const CTRL: Modifiers = { ...NO_MODIFIERS, ctrl: true };

/** A 200x150 frame onto a 300x225 picture, at (300,300). */
const picture: ImageCanvasItem = buildImagePreviewItem(
  {
    ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300, x: 300, y: 300, width: 200, height: 150 }),
    id: 'picture',
  },
  { x: -40, y: -30, width: 300, height: 225, rotation: 0 },
);
// Its left edge, x = 520, is a line the frame's right edge (x = 500) can reach.
const sibling = createRectangleItem({ id: 'sibling', x: 520, y: 100, width: 50, height: 50 });
const doc = docOf([picture, sibling]);
const ctx = ctxOf(doc, ['picture'], 1, 'select');
const STAGE = { x: 0, y: 0, width: doc.canvas.width, height: doc.canvas.height };

const inCrop = (): GestureState => ({ ...IDLE_STATE, crop: startCropMode(picture) });

/** A drag of the frame's middle-right handle, pressed on the handle. */
function frameDrag(state: GestureState): { drag: CropDrag; press: Point } {
  if (!state.crop) throw new Error('Expected crop mode.');
  const press = getShapeHandlePoints(state.crop.previewItem)['middle-right'];
  const drag = beginCropDrag(state.crop, { kind: 'crop-frame-handle', handle: 'middle-right' }, press, {
    siblingBoxes: [getItemAABB(sibling)],
    stageBounds: STAGE,
  });
  return { drag, press };
}

const rightEdge = (state: GestureState) => (state.crop ? state.crop.previewItem.x + state.crop.previewItem.width : null);

describe('step: a crop drag', () => {
  it('moves with each move, snapping unless Ctrl is held', () => {
    const { drag, press } = frameDrag(inCrop());
    const results = playPure(ctx, [begin(drag), move(ctx, { x: press.x + 16, y: press.y }, NO_MODIFIERS, 1)], inCrop());
    expect(rightEdge(last(results).state)).toBeCloseTo(520, 9);
    expect(last(results).state.gesture).toMatchObject({ kind: 'crop-resize', guides: [{ orientation: 'vertical', position: 520 }] });
  });

  it('resolves its release at the point with the release\'s own keys, writes the preview, and stays in crop mode', () => {
    const { drag, press } = frameDrag(inCrop());
    const point = { x: press.x + 16, y: press.y };
    // The last move holds Ctrl; the release does not: the release's keys win, so it snaps.
    const results = playPure(ctx, [begin(drag), move(ctx, point, CTRL, 1), release(ctx, point, NO_MODIFIERS)], inCrop());
    expect(rightEdge(results[1].state)).toBeCloseTo(516, 9);
    const ended = last(results).state;
    expect(rightEdge(ended)).toBeCloseTo(520, 9);
    expect(ended.gesture).toEqual({ kind: 'idle' });
    expect(ended.crop?.itemId).toBe('picture');
    if (!ended.crop) throw new Error('Expected crop mode.');
    expect(effectsOf(results)[2]).toEqual([
      { kind: 'update-item', itemId: 'picture', changes: cropCommitChanges(ended.crop, ctx.scene.orderedItems[0]) },
    ]);
  });

  it('writes the preview as the last move left it when the release has no point', () => {
    const { drag, press } = frameDrag(inCrop());
    const results = playPure(ctx, [begin(drag), move(ctx, { x: press.x + 10, y: press.y }, CTRL, 1), release(ctx, null, NO_MODIFIERS)], inCrop());
    expect(rightEdge(last(results).state)).toBeCloseTo(510, 9);
    expect(last(results).state.crop?.previewItem).toBe(results[1].state.crop?.previewItem);
    expect(effectsOf(results)[2]).toHaveLength(1);
  });

  it('goes back where it started on a lost release or a cancel, crop mode staying, nothing written', () => {
    for (const lost of [move(ctx, { x: 0, y: 0 }, NO_MODIFIERS, 0), cancel]) {
      const from = inCrop();
      const { drag, press } = frameDrag(from);
      const results = playPure(ctx, [begin(drag), move(ctx, { x: press.x + 16, y: press.y }, NO_MODIFIERS, 1), lost], from);
      const dropped = last(results).state;
      expect(dropped.gesture).toEqual({ kind: 'idle' });
      expect(dropped.crop).toEqual(from.crop && cancelCropDrag(from.crop, drag));
      expect(dropped.crop?.previewItem).toBe(from.crop?.previewItem);
      expect(effectsOf(results)[2]).toEqual([]);
    }
  });

  it('is not begun outside crop mode', () => {
    const { drag } = frameDrag(inCrop());
    const [result] = play(ctx, [begin(drag)], IDLE_STATE);
    expect(result.state).toBe(IDLE_STATE);
  });

  it('leaves crop mode as it was when a session begins', () => {
    const from = inCrop();
    const session = createDragSession(sibling, { x: 530, y: 110 }, snapOf(doc, ['sibling']));
    const [result] = playPure(ctx, [begin(session)], from);
    expect(result.state.crop).toBe(from.crop);
  });
});

describe('step: crop mode ends', () => {
  it('on Escape, with a crop drag running: the image as it was on the way in, consumed, the drag not resolved', () => {
    const from = inCrop();
    const { drag, press } = frameDrag(from);
    // The document already holds a crop written by an earlier drag.
    const earlier = { ...picture, crop: { ...picture.crop, width: picture.crop.width - 20 } };
    const edited = ctxOf(docOf([earlier, sibling]), ['picture'], 1, 'select');
    const results = playPure(edited, [begin(drag), move(edited, { x: press.x + 16, y: press.y }, NO_MODIFIERS, 1), escape(false, false)], from);
    const result = last(results);
    expect(result.consumed).toBe(true);
    expect(result.state.crop).toBeNull();
    expect(result.state.gesture).toEqual({ kind: 'idle' });
    expect(result.effects).toEqual([
      { kind: 'update-item', itemId: 'picture', changes: expect.objectContaining({ crop: picture.crop }) },
    ]);
  });

  it('not on an Escape in a text field, and an Escape outside crop mode is not crop\'s', () => {
    const [inField] = play(ctx, [escape(true, false)], inCrop());
    expect(inField.consumed).toBe(false);
    expect(inField.state.crop).not.toBeNull();
    const [outside] = play(ctx, [escape(false, false)], IDLE_STATE);
    expect(outside).toEqual({ state: IDLE_STATE, effects: [], consumed: false });
  });

  it('not on an Escape a popover, a menu or a dialog takes, with a crop drag running; the next Escape ends it (decided by Mike, 2026-12-04)', () => {
    const from = inCrop();
    const { drag, press } = frameDrag(from);
    const results = playPure(ctx, [begin(drag), move(ctx, { x: press.x + 16, y: press.y }, NO_MODIFIERS, 1), escape(false, true), escape(false, false)], from);
    expect(results[2]).toEqual({ state: results[1].state, effects: [], consumed: false });
    expect(last(results).consumed).toBe(true);
    expect(last(results).state.crop).toBeNull();
  });

  it('on the overlay\'s double-press, with a crop drag running: the preview written as the last move left it', () => {
    const from = inCrop();
    const { drag, press } = frameDrag(from);
    const results = playPure(ctx, [begin(drag), move(ctx, { x: press.x + 10, y: press.y }, CTRL, 1), cropCommit], from);
    const moved = results[1].state.crop;
    if (!moved || !from.crop) throw new Error('Expected crop mode.');
    expect(moved).toEqual(resolveCropDrag(from.crop, drag, { x: press.x + 10, y: press.y }, CTRL, { zoom: 1 }).mode);
    expect(last(results).state.crop).toBeNull();
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    expect(last(results).effects).toEqual([
      { kind: 'update-item', itemId: 'picture', changes: cropCommitChanges(moved, ctx.scene.orderedItems[0]) },
    ]);
  });

  it('when its image leaves the document during a crop drag: nothing written', () => {
    const from = inCrop();
    const { drag, press } = frameDrag(from);
    const gone = ctxOf(docOf([sibling]), [], 1, 'select');
    const results = playPure(ctx, [begin(drag), move(ctx, { x: press.x + 10, y: press.y }, NO_MODIFIERS, 1), { ctx: gone }], from);
    expect(last(results).state.crop).toBeNull();
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    expect(last(results).effects).toEqual([]);
  });
});

describe('step: crop mode entered by an image\'s double-click', () => {
  it('starts crop mode on the document\'s image, so Escape after a nudge writes nothing back (crop entered one render behind)', () => {
    // The scene drew the image before a nudge; the document already holds it nudged.
    const nudged = { ...picture, x: picture.x + 10 };
    const nudgedCtx: GestureContext = ctxOf(docOf([nudged, sibling]), ['picture'], 1, 'select');
    const results = playPure(nudgedCtx, [itemDoublePress('picture'), escape(false, false)], IDLE_STATE);
    expect(results[0].state.crop?.originalItem.x).toBe(nudged.x);
    expect(last(results).consumed).toBe(true);
    expect(last(results).effects).toEqual([]);
  });

  it('starts nothing on an item that is not an image', () => {
    const [result] = play(ctxOf(doc, ['sibling'], 1, 'select'), [itemDoublePress('sibling')], IDLE_STATE);
    expect(result.state).toBe(IDLE_STATE);
  });
});
