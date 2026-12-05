import { describe, expect, it } from 'vitest';

import { createImageItem, createRectangleItem } from '../../document/documentDefaults';
import type { ImageCanvasItem } from '../../document/documentTypes';
import type { ResizeHandle } from '../../geometry/handles';
import type { Point } from '../../geometry/transform2d';
import {
  cancel,
  ctxOf,
  docOf,
  doubleClick,
  effectsOf,
  escape,
  GOLDEN_VARIANTS,
  goldenDocOf,
  goldenGesture,
  goldenImage,
  goldenResultOf,
  last,
  LEFT_PRESS,
  move,
  play,
  playPure,
  press,
  release,
  type PressInput,
} from '../../../test/gestureTable';
import { beginCropDrag, cancelCropDrag, cropCommitChanges, startCropMode, type CropDrag } from './cropDrag';
import { guidesOf, IDLE_STATE } from './gesture';
import type { GestureContext, GestureState, PressTarget } from './gestureTypes';
import { buildImagePreviewItem } from './imageCropGeometry';
import { getShapeHandlePoints } from './solvers';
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

const FRAME_HANDLE: Extract<PressTarget, { kind: 'crop-frame-handle' }> = { kind: 'crop-frame-handle', handle: 'middle-right' };

/** A drag of the frame's middle-right handle, pressed on the handle: the drag a press there starts, and the point. */
function frameDrag(state: GestureState): { drag: CropDrag; press: Point } {
  if (!state.crop) throw new Error('Expected crop mode.');
  const press = getShapeHandlePoints(state.crop.previewItem)['middle-right'];
  const drag = beginCropDrag(state.crop, FRAME_HANDLE, press, {
    siblingBoxes: [getItemAABB(sibling)],
    stageBounds: STAGE,
  });
  return { drag, press };
}

/** The press on the frame's middle-right handle, which starts that drag in step. */
const pressFrame = (on: GestureContext, point: Point) => press(on, FRAME_HANDLE, point, LEFT_PRESS);

const rightEdge = (state: GestureState) => (state.crop ? state.crop.previewItem.x + state.crop.previewItem.width : null);

describe('step: a crop drag', () => {
  it('moves with each move, snapping unless Ctrl is held', () => {
    const { drag, press } = frameDrag(inCrop());
    const results = playPure(ctx, [pressFrame(ctx, press), move(ctx, { x: press.x + 16, y: press.y }, NO_MODIFIERS, 1)], inCrop());
    // The press starts the drag beginCropDrag builds for that handle.
    expect(results[0].state.gesture).toEqual(drag);
    expect(rightEdge(last(results).state)).toBeCloseTo(520, 9);
    expect(last(results).state.gesture).toMatchObject({ kind: 'crop-resize', guides: [{ orientation: 'vertical', position: 520 }] });
  });

  it('resolves its release at the point with the release\'s own keys, writes the preview, and stays in crop mode', () => {
    const { press } = frameDrag(inCrop());
    const point = { x: press.x + 16, y: press.y };
    // The last move holds Ctrl; the release does not: the release's keys win, so it snaps.
    const results = playPure(ctx, [pressFrame(ctx, press), move(ctx, point, CTRL, 1), release(ctx, point, NO_MODIFIERS)], inCrop());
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

  it('goes back where it started on a lost release or a cancel, crop mode staying, nothing written', () => {
    for (const lost of [move(ctx, { x: 0, y: 0 }, NO_MODIFIERS, 0), cancel]) {
      const from = inCrop();
      const { drag, press } = frameDrag(from);
      const results = playPure(ctx, [pressFrame(ctx, press), move(ctx, { x: press.x + 16, y: press.y }, NO_MODIFIERS, 1), lost], from);
      const dropped = last(results).state;
      expect(dropped.gesture).toEqual({ kind: 'idle' });
      expect(dropped.crop).toEqual(from.crop && cancelCropDrag(from.crop, drag));
      expect(dropped.crop?.previewItem).toBe(from.crop?.previewItem);
      expect(effectsOf(results)[2]).toEqual([]);
    }
  });

});

describe('step: crop mode ends', () => {
  // Changed by "Escape cancels any drag" (Mike 12-04): the first Escape
  // cancels the crop drag, crop mode staying (gesture.escape.test.ts); the
  // second leaves crop mode as before.
  it('on Escape, with a crop drag running: the drag cancelled, crop mode stays; the next Escape gives the image as it was on the way in', () => {
    const from = inCrop();
    const { press } = frameDrag(from);
    // The document already holds a crop written by an earlier drag.
    const earlier = { ...picture, crop: { ...picture.crop, width: picture.crop.width - 20 } };
    const edited = ctxOf(docOf([earlier, sibling]), ['picture'], 1, 'select');
    const results = playPure(
      edited,
      [pressFrame(edited, press), move(edited, { x: press.x + 16, y: press.y }, NO_MODIFIERS, 1), escape(false, false), escape(false, false)],
      from,
    );
    expect(results[2]).toMatchObject({ consumed: true, effects: [], state: { crop: from.crop, gesture: { kind: 'idle' } } });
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

  // Changed by "Escape cancels any drag": a running crop drag takes Escape
  // before an open popover, menu or dialog (the planning session, 12-05);
  // with no drag running the menu still takes it first (decided by Mike,
  // 2026-12-04), and the Escape after that ends crop mode.
  it('cancels a running crop drag on an Escape a popover, a menu or a dialog would take; with none running, the menu takes it, and the next Escape ends crop mode', () => {
    const from = inCrop();
    const { press } = frameDrag(from);
    const results = playPure(
      ctx,
      [pressFrame(ctx, press), move(ctx, { x: press.x + 16, y: press.y }, NO_MODIFIERS, 1), escape(false, true), escape(false, true), escape(false, false)],
      from,
    );
    expect(results[2]).toMatchObject({ consumed: true, effects: [], state: { crop: from.crop, gesture: { kind: 'idle' } } });
    expect(results[3]).toEqual({ state: results[2].state, effects: [], consumed: false });
    expect(last(results).consumed).toBe(true);
    expect(last(results).state.crop).toBeNull();
  });

  it('on a double-click of the picture, with its first press\'s pan running: the preview written as the last move left it', () => {
    const from = inCrop();
    const onPicture: PressTarget = { kind: 'crop-image' };
    const first = { x: 400, y: 375 };
    const nudged = { x: 402, y: 375 };
    const results = playPure(
      ctx,
      [
        press(ctx, onPicture, first, { ...LEFT_PRESS, serial: 1 }),
        move(ctx, nudged, NO_MODIFIERS, 1),
        press(ctx, onPicture, nudged, { ...LEFT_PRESS, serial: 2, timeMs: 100 }),
      ],
      from,
    );
    const moved = results[1].state.crop;
    if (!moved || !from.crop) throw new Error('Expected crop mode.');
    expect(moved.previewItem).not.toEqual(from.crop.previewItem);
    expect(last(results).state.crop).toBeNull();
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    expect(last(results).effects).toEqual([
      { kind: 'update-item', itemId: 'picture', changes: cropCommitChanges(moved, ctx.scene.orderedItems[0]) },
    ]);
  });

  it('when its image leaves the document during a crop drag: nothing written', () => {
    const from = inCrop();
    const { press } = frameDrag(from);
    const gone = ctxOf(docOf([sibling]), [], 1, 'select');
    const results = playPure(ctx, [pressFrame(ctx, press), move(ctx, { x: press.x + 10, y: press.y }, NO_MODIFIERS, 1), { ctx: gone }], from);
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
    const onPicture: PressTarget = { kind: 'item', itemId: 'picture', nodeId: 'picture' };
    const results = playPure(nudgedCtx, [...doubleClick(nudgedCtx, onPicture, { x: 410, y: 375 }, 1), escape(false, false)], IDLE_STATE);
    expect(results[2].state.crop?.originalItem.x).toBe(nudged.x);
    expect(last(results).consumed).toBe(true);
    expect(last(results).effects).toEqual([]);
  });

  it('starts nothing on an item that is not an image', () => {
    const siblingSelected = ctxOf(doc, ['sibling'], 1, 'select');
    const onSibling: PressTarget = { kind: 'item', itemId: 'sibling', nodeId: 'sibling' };
    const results = play(siblingSelected, doubleClick(siblingSelected, onSibling, { x: 540, y: 120 }, 1), IDLE_STATE);
    expect(last(results).state.crop).toBeNull();
    expect(last(results).effects).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// E9, ported from the hook test: each title is the old test's, H62, H63, H66,
// H67, H69 and H103 of the E9 ledger in docs/reviews/progress/pr-13b.md. The
// old tests entered crop mode by the item's double-click and pressed the crop
// overlay without a native event.

const overlayPress: PressInput = { button: 0, mods: NO_MODIFIERS, timeMs: 0, serial: 0 };
const anImage = (id: string, place: Partial<ImageCanvasItem>): ImageCanvasItem => ({
  ...createImageItem({ src: 'data:image/png;base64,AAA', mimeType: 'image/png', originalWidth: 160, originalHeight: 90 }),
  ...place,
  id,
});
const cropOf = (state: GestureState) => {
  if (!state.crop) throw new Error('Expected crop mode.');
  return state.crop;
};
/** The state after a double-click at `point` on the image `itemId`, which the context selects: crop mode on it. */
const enteredCrop = (selected: GestureContext, itemId: string, point: Point) =>
  last(playPure(selected, doubleClick(selected, { kind: 'item', itemId, nodeId: itemId }, point, 1), IDLE_STATE)).state;

describe('step: crop mode, entered by a double-click', () => {
  it('enters crop mode from a selected image double-click without requiring custom pointer cadence samples', () => {
    const image = anImage('selected-image', {});
    const selected = ctxOf(docOf([image]), ['selected-image'], 1, 'select');
    const results = playPure(selected, doubleClick(selected, { kind: 'item', itemId: 'selected-image', nodeId: 'selected-image' }, { x: 140, y: 140 }, 1), IDLE_STATE);
    expect(last(results).effects).toEqual([]);
    expect(last(results).state.crop).toMatchObject({ itemId: 'selected-image', previewItem: { crop: image.crop } });
  });

  it('enters crop mode when a direct image double-click outruns the selection rerender', () => {
    const image = anImage('stale-selection-image', {});
    const unselected = ctxOf(docOf([image]), [], 1, 'select');
    const results = playPure(
      unselected,
      // play applies the press's selection; the `{ ctx }` entry puts it back, not yet caught up.
      [
        press(unselected, { kind: 'item', itemId: 'stale-selection-image', nodeId: 'stale-selection-image' }, { x: 140, y: 140 }, { ...LEFT_PRESS, serial: 1 }),
        release(unselected, { x: 140, y: 140 }, NO_MODIFIERS),
        { ctx: unselected },
        press(unselected, { kind: 'item', itemId: 'stale-selection-image', nodeId: 'stale-selection-image' }, { x: 140, y: 140 }, { ...LEFT_PRESS, serial: 2, timeMs: 100 }),
      ],
      IDLE_STATE,
    );
    expect(effectsOf(results)[0]).toEqual([{ kind: 'select', nodeId: 'stale-selection-image' }]);
    expect(last(results).state.crop).toMatchObject({ itemId: 'stale-selection-image', previewItem: { crop: image.crop } });
  });

  it('keeps the crop frame fixed while crop-mode rotation changes only the source transform', () => {
    const image = anImage('crop-rotate-image', { x: 520, y: 320, width: 160, height: 90, crop: { x: 20, y: 10, width: 100, height: 60 } });
    const selected = ctxOf(docOf([image]), ['crop-rotate-image'], 1, 'select');
    const entered = enteredCrop(selected, 'crop-rotate-image', { x: 600, y: 365 });
    const initial = cropOf(entered);
    const rotater = getShapeHandlePoints(initial.fullImageItem).rotater;
    const center = { x: initial.fullImageItem.x + initial.fullImageItem.width / 2, y: initial.fullImageItem.y + initial.fullImageItem.height / 2 };
    const results = playPure(
      selected,
      [
        press(selected, { kind: 'crop-image-handle', handle: 'rotater' }, rotater, overlayPress),
        move(selected, { x: center.x + initial.fullImageItem.width / 2 + 40, y: center.y }, NO_MODIFIERS, 1),
        release(selected, { x: center.x + initial.fullImageItem.width / 2 + 40, y: center.y }, NO_MODIFIERS),
        ...doubleClick(selected, { kind: 'crop-image' }, center, 3),
      ],
      entered,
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
        press(selected, frameHandle, { x: 120, y: 35 }, overlayPress),
        move(selected, { x: 126, y: 35 }, NO_MODIFIERS, 1),
        release(selected, { x: 126, y: 35 }, NO_MODIFIERS),
        press(selected, frameHandle, { x: 132, y: 35 }, overlayPress),
        move(selected, { x: 126, y: 35 }, CTRL, 1),
      ],
      enteredCrop(selected, 'crop-image', { x: 70, y: 35 }),
    );
    expect(guidesOf(results[1].state)).toEqual([{ orientation: 'vertical', position: 132 }]);
    expect(cropOf(results[1].state).previewItem.width).toBeCloseTo(112, 10);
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
        press(selected, { kind: 'crop-frame-handle', handle: 'middle-right' }, { x: 180, y: 35 }, overlayPress),
        move(selected, { x: 100, y: 35 }, CTRL, 1),
        release(selected, { x: 100, y: 35 }, CTRL),
        { ctx: ctxOf(docOf([reset]), ['crop-image'], 1, 'select') },
        escape(false, false),
      ],
      enteredCrop(selected, 'crop-image', { x: 100, y: 35 }),
    );
    // The gesture is in the document as it ends, where the properties panel can see it, and crop mode carries on.
    expect(effectsOf(results)).toEqual([
      [],
      [],
      [{ kind: 'update-item', itemId: 'crop-image', changes: expect.objectContaining({ width: 80, sourceTransform: expect.objectContaining({ x: 0, width: 160 }) }) }],
      [],
      [{ kind: 'update-item', itemId: 'crop-image', changes: expect.objectContaining({ width: 160, sourceTransform: image.sourceTransform }) }],
    ]);
    expect(results[2].state.crop).not.toBeNull();
    expect(cropOf(results[3].state).previewItem.sourceTransform.width).toBe(80);
    expect(cropOf(results[3].state).fullImageItem.width).toBe(80);
    expect(last(results).state.crop).toBeNull();
    expect(last(results).consumed).toBe(true);
  });

  it('puts a crop gesture back where it started and stays in crop mode', () => {
    const image = anImage('image', { x: 100, y: 100, width: 200, height: 100, originalWidth: 200, originalHeight: 100 });
    const selected = ctxOf(docOf([image]), ['image'], 1, 'select');
    const entered = enteredCrop(selected, 'image', { x: 200, y: 150 });
    const results = playPure(
      selected,
      [
        press(selected, { kind: 'crop-frame-handle', handle: 'bottom-right' }, { x: 300, y: 200 }, overlayPress),
        move(selected, { x: 1200, y: 400 }, NO_MODIFIERS, 1),
        cancel,
      ],
      entered,
    );
    const before = cropOf(entered).previewItem;
    expect(cropOf(results[1].state).previewItem).not.toEqual(before);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    expect(cropOf(last(results).state).previewItem).toEqual(before);
    expect(effectsOf(results).flat()).toEqual([]);
  });
});

// Rows of the deleted golden table (gestureGolden/crop.json at 8e2c9434^),
// each titled with its recorded label: its image, cropped to 200 by 150 from
// a 300 by 225 picture and turned 0 or 90 degrees, in crop mode among its
// siblings on its stage; a press 2, -1 off a frame handle (by 23, 17) or a
// picture handle (by 37, 23), or 50, 40 into the frame for a pan (by 17, 9);
// and the commit and guides it recorded (a turned item's guides are in its
// own frame). The snap distance is 8 screen pixels at every zoom; Ctrl turns
// snapping off.
describe('step: the golden table\'s recorded crop drags', () => {
  const V = (position: number) => ({ orientation: 'vertical', position });
  const H = (position: number) => ({ orientation: 'horizontal', position });
  type Box = { x: number; y: number; width: number; height: number };
  const rows: Array<[string, string, string, Box & { rotation: number }, Box, Box & { rotation: number }, object[]]> = [
    ['crop-resize | r0 | bottom-right | z0.28', 'frame bottom-right', 'z0.28', { x: 300, y: 300, width: 223, height: 180, rotation: 0 }, { x: 53.333333333, y: 40, width: 297.333333333, height: 240 }, { x: -40, y: -30, width: 300, height: 225, rotation: 0 }, [H(480)]],
    ['crop-resize | r0 | bottom-right | z1', 'frame bottom-right', 'z1', { x: 300, y: 300, width: 223, height: 167, rotation: 0 }, { x: 53.333333333, y: 40, width: 297.333333333, height: 222.666666667 }, { x: -40, y: -30, width: 300, height: 225, rotation: 0 }, []],
    ['crop-resize | r90 | top-left | z1', 'frame top-left', 'z1', { x: 330, y: 317, width: 183, height: 180, rotation: 90 }, { x: 76, y: 0, width: 244, height: 240 }, { x: -57, y: 0, width: 300, height: 225, rotation: 0 },
      [{ ...H(-30), frame: { origin: { x: 300, y: 300 }, rotation: 90 } }]],
    ['crop-resize | r90 | top-left | z8', 'frame top-left', 'z8', { x: 323, y: 317, width: 183, height: 173, rotation: 90 }, { x: 76, y: 9.333333333, width: 244, height: 230.666666667 }, { x: -57, y: -7, width: 300, height: 225, rotation: 0 }, []],
    ['crop-pan | r0 | z0.28 | a', 'pan', 'z0.28', { x: 300, y: 300, width: 200, height: 150, rotation: 0 }, { x: 40, y: 16.666666667, width: 266.666666667, height: 200 }, { x: -30, y: -12.5, width: 300, height: 225, rotation: 0 }, [V(420), H(400)]],
    ['crop-pan | r0 | z1 | a', 'pan', 'z1', { x: 300, y: 300, width: 200, height: 150, rotation: 0 }, { x: 40, y: 28, width: 266.666666667, height: 200 }, { x: -30, y: -21, width: 300, height: 225, rotation: 0 }, [V(420)]],
    ['crop-pan | r0 | z8 | a', 'pan', 'z8', { x: 300, y: 300, width: 200, height: 150, rotation: 0 }, { x: 30.666666667, y: 28, width: 266.666666667, height: 200 }, { x: -23, y: -21, width: 300, height: 225, rotation: 0 }, []],
    ['crop-full-resize | r0 | middle-right | z1', 'picture middle-right', 'z1', { x: 300, y: 300, width: 200, height: 150, rotation: 0 },
      { x: 47.058823529, y: 52.941176471, width: 235.294117647, height: 176.470588235 }, { x: -40, y: -45, width: 340, height: 255, rotation: 0 }, [V(600)]],
    ['crop-full-resize | r0 | middle-right | ctrl z1', 'picture middle-right', 'ctrl z1', { x: 300, y: 300, width: 200, height: 150, rotation: 0 },
      { x: 47.477744807, y: 52.077151335, width: 237.388724036, height: 178.041543027 }, { x: -40, y: -43.875, width: 337, height: 252.75, rotation: 0 }, []],
    ['crop-full-resize | r0 | middle-right | z8', 'picture middle-right', 'z8', { x: 300, y: 300, width: 200, height: 150, rotation: 0 },
      { x: 47.477744807, y: 52.077151335, width: 237.388724036, height: 178.041543027 }, { x: -40, y: -43.875, width: 337, height: 252.75, rotation: 0 }, []],
    ['crop-full-resize | r90 | middle-right | z0.28', 'picture middle-right', 'z0.28', { x: 300, y: 300, width: 200, height: 150, rotation: 90 },
      { x: 53.333333333, y: 40, width: 266.666666667, height: 200 }, { x: -40, y: -30, width: 300, height: 225, rotation: 0 }, [H(560)]],
    ['crop-full-resize | r90 | middle-right | z1', 'picture middle-right', 'z1', { x: 300, y: 300, width: 200, height: 150, rotation: 90 },
      { x: 49.535603715, y: 47.832817337, width: 247.678018576, height: 185.758513932 }, { x: -40, y: -38.625, width: 323, height: 242.25, rotation: 0 }, []],
  ];

  it.each(rows)('%s', (label, part, variant, frame, crop, sourceTransform, guides) => {
    const rotation = label.includes('| r90 |') ? 90 : 0;
    const image = buildImagePreviewItem(goldenImage(`crop r${rotation}`, true, rotation), { x: -40, y: -30, width: 300, height: 225, rotation: 0 });
    const { zoom, mods } = GOLDEN_VARIANTS[variant];
    const ctx = ctxOf(goldenDocOf([image]), [image.id], zoom, 'select');
    const from: GestureState = { ...IDLE_STATE, crop: startCropMode(image) };
    const [kind, handle] = part.split(' ') as [string, ResizeHandle];
    const handleOf = (item: ImageCanvasItem) => ({ x: getShapeHandlePoints(item)[handle].x + 2, y: getShapeHandlePoints(item)[handle].y - 1 });
    let gesture: [PressTarget, Point, Point];
    if (kind === 'pan') {
      const corner = getShapeHandlePoints(image)['top-left'];
      gesture = [{ kind: 'crop-image' }, { x: corner.x + 50, y: corner.y + 40 }, { x: 17, y: 9 }];
    } else if (kind === 'frame') {
      gesture = [{ kind: 'crop-frame-handle', handle }, handleOf(image), { x: 23, y: 17 }];
    } else {
      gesture = [{ kind: 'crop-image-handle', handle }, handleOf(startCropMode(image).fullImageItem), { x: 37, y: 23 }];
    }
    const result = goldenResultOf(playPure(ctx, goldenGesture(ctx, ...gesture, mods), from));
    expect(result.guides).toEqual(guides);
    expect(result.effects).toEqual([{ kind: 'update-item', itemId: image.id, changes: { ...frame, crop, sourceTransform, scaleX: 1, scaleY: 1 } }]);
  });
});
