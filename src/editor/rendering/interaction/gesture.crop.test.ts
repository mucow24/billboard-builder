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
  LEFT_PRESS,
  move,
  play,
  playPure,
  press,
  release,
  snapOf,
  type PressInput,
} from '../../../test/gestureTable';
import { beginCropDrag, cancelCropDrag, cropCommitChanges, resolveCropDrag, startCropMode, type CropDrag } from './cropDrag';
import { guidesOf, IDLE_STATE } from './gesture';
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

// ---------------------------------------------------------------------------
// E9, ported from the hook test: each title is the old test's, H62, H63, H66,
// H67, H69 and H103 of the E9 ledger in docs/reviews/progress/pr-13b.md. The
// old tests entered crop mode by the item's double-click and pressed the crop
// overlay without a native event.

const overlayPress: PressInput = { button: 0, mods: NO_MODIFIERS, native: false, timeMs: 0 };
const anImage = (id: string, place: Partial<ImageCanvasItem>): ImageCanvasItem => ({
  ...createImageItem({ src: 'data:image/png;base64,AAA', mimeType: 'image/png', originalWidth: 160, originalHeight: 90 }),
  ...place,
  id,
});
const cropOf = (state: GestureState) => {
  if (!state.crop) throw new Error('Expected crop mode.');
  return state.crop;
};

describe('step: crop mode, entered by a double-click', () => {
  it('enters crop mode from a selected image double-click without requiring custom pointer cadence samples', () => {
    const image = anImage('selected-image', {});
    const selected = ctxOf(docOf([image]), ['selected-image'], 1, 'select');
    const results = playPure(selected, [itemDoublePress('selected-image')], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[]]);
    expect(last(results).state.crop).toMatchObject({ itemId: 'selected-image', previewItem: { crop: image.crop } });
  });

  it('enters crop mode when a direct image double-click outruns the selection rerender', () => {
    const image = anImage('stale-selection-image', {});
    const unselected = ctxOf(docOf([image]), [], 1, 'select');
    const results = playPure(
      unselected,
      // play applies the press's selection; the `{ ctx }` entry puts it back, not yet caught up.
      [
        press(unselected, { kind: 'item', itemId: 'stale-selection-image', nodeId: 'stale-selection-image' }, { x: 140, y: 140 }, LEFT_PRESS),
        { ctx: unselected },
        itemDoublePress('stale-selection-image'),
      ],
      IDLE_STATE,
    );
    expect(effectsOf(results)[0]).toEqual([{ kind: 'select', nodeId: 'stale-selection-image' }]);
    expect(last(results).state.crop).toMatchObject({ itemId: 'stale-selection-image', previewItem: { crop: image.crop } });
  });

  it('keeps the crop frame fixed while crop-mode rotation changes only the source transform', () => {
    const image = anImage('crop-rotate-image', { x: 520, y: 320, width: 160, height: 90, crop: { x: 20, y: 10, width: 100, height: 60 } });
    const selected = ctxOf(docOf([image]), ['crop-rotate-image'], 1, 'select');
    const [entered] = playPure(selected, [itemDoublePress('crop-rotate-image')], IDLE_STATE);
    const initial = cropOf(entered.state);
    const rotater = getShapeHandlePoints(initial.fullImageItem).rotater;
    const center = { x: initial.fullImageItem.x + initial.fullImageItem.width / 2, y: initial.fullImageItem.y + initial.fullImageItem.height / 2 };
    const results = playPure(
      selected,
      [
        press(selected, { kind: 'crop-image-handle', handle: 'rotater' }, rotater, overlayPress),
        move(selected, { x: center.x + initial.fullImageItem.width / 2 + 40, y: center.y }, NO_MODIFIERS, 1),
        cropCommit,
      ],
      entered.state,
    );
    const turned = cropOf(results[1].state);
    expect(turned.previewItem).toMatchObject({
      x: initial.previewItem.x,
      y: initial.previewItem.y,
      width: initial.previewItem.width,
      height: initial.previewItem.height,
      rotation: image.rotation,
    });
    expect(Math.abs(turned.previewItem.sourceTransform.rotation)).toBeGreaterThan(10);
    expect(Math.abs(turned.fullImageItem.rotation)).toBeGreaterThan(10);
    expect(last(results).effects).toEqual([
      {
        kind: 'update-item',
        itemId: 'crop-rotate-image',
        changes: expect.objectContaining({ rotation: image.rotation, sourceTransform: expect.objectContaining({ rotation: expect.any(Number) }) }),
      },
    ]);
  });

  it('snaps crop-resize previews to guides and disables that snapping while ctrl is held', () => {
    const image = anImage('crop-image', { originalWidth: 160, originalHeight: 50, x: 20, y: 10, width: 100, height: 50, crop: { x: 20, y: 0, width: 100, height: 50 } });
    const target = createRectangleItem({ id: 'snap-target', x: 132, y: 0, width: 40, height: 80 });
    const selected = ctxOf(docOf([image, target]), ['crop-image'], 1, 'select');
    const frameHandle = { kind: 'crop-frame-handle', handle: 'middle-right' } as const;
    const results = playPure(
      selected,
      [
        itemDoublePress('crop-image'),
        press(selected, frameHandle, { x: 120, y: 35 }, overlayPress),
        move(selected, { x: 126, y: 35 }, NO_MODIFIERS, 1),
        release(selected, { x: 126, y: 35 }, NO_MODIFIERS),
        press(selected, frameHandle, { x: 132, y: 35 }, overlayPress),
        move(selected, { x: 126, y: 35 }, CTRL, 1),
      ],
      IDLE_STATE,
    );
    expect(guidesOf(results[2].state)).toEqual([{ orientation: 'vertical', position: 132 }]);
    expect(cropOf(results[2].state).previewItem.width).toBeCloseTo(112, 10);
    expect(guidesOf(last(results).state)).toEqual([]);
    expect(cropOf(last(results).state).previewItem.width).toBeCloseTo(106, 10);
  });

  it('writes each crop gesture to the document as it ends, follows the document, and puts the image back on Escape', () => {
    const image = anImage('crop-image', { originalWidth: 160, originalHeight: 50, x: 20, y: 10, width: 160, height: 50 });
    const selected = ctxOf(docOf([image]), ['crop-image'], 1, 'select');
    // The panel's Reset crop then changes the document's copy.
    const reset = { ...image, width: 80, sourceTransform: { x: 0, y: 0, width: 80, height: 50, rotation: 0 } };
    const results = playPure(
      selected,
      [
        itemDoublePress('crop-image'),
        press(selected, { kind: 'crop-frame-handle', handle: 'middle-right' }, { x: 180, y: 35 }, overlayPress),
        move(selected, { x: 100, y: 35 }, CTRL, 1),
        release(selected, { x: 100, y: 35 }, CTRL),
        { ctx: ctxOf(docOf([reset]), ['crop-image'], 1, 'select') },
        escape(false, false),
      ],
      IDLE_STATE,
    );
    // The gesture is in the document as it ends, where the properties panel can see it, and crop mode carries on.
    expect(effectsOf(results)).toEqual([
      [],
      [],
      [],
      [{ kind: 'update-item', itemId: 'crop-image', changes: expect.objectContaining({ width: 80, sourceTransform: expect.objectContaining({ x: 0, width: 160 }) }) }],
      [],
      [{ kind: 'update-item', itemId: 'crop-image', changes: expect.objectContaining({ width: 160, sourceTransform: image.sourceTransform }) }],
    ]);
    expect(results[3].state.crop).not.toBeNull();
    expect(cropOf(results[4].state).previewItem.sourceTransform.width).toBe(80);
    expect(cropOf(results[4].state).fullImageItem.width).toBe(80);
    expect(last(results).state.crop).toBeNull();
    expect(last(results).consumed).toBe(true);
  });

  it('puts a crop gesture back where it started and stays in crop mode', () => {
    const image = anImage('image', { x: 100, y: 100, width: 200, height: 100, originalWidth: 200, originalHeight: 100 });
    const selected = ctxOf(docOf([image]), ['image'], 1, 'select');
    const results = playPure(
      selected,
      [
        itemDoublePress('image'),
        press(selected, { kind: 'crop-frame-handle', handle: 'bottom-right' }, { x: 300, y: 200 }, overlayPress),
        move(selected, { x: 1200, y: 400 }, NO_MODIFIERS, 1),
        cancel,
      ],
      IDLE_STATE,
    );
    const before = cropOf(results[0].state).previewItem;
    expect(cropOf(results[2].state).previewItem).not.toEqual(before);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    expect(cropOf(last(results).state).previewItem).toEqual(before);
    expect(effectsOf(results).flat()).toEqual([]);
  });
});
