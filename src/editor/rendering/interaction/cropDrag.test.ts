import { describe, expect, it } from 'vitest';

import { createImageItem, createRectangleItem } from '../../document/documentDefaults';
import type { ImageCanvasItem } from '../../document/documentTypes';
import type { ResizeHandle } from '../../geometry/handles';
import { buildSnapCandidates, SNAP_THRESHOLD } from '../../geometry/snapping';
import type { Point } from '../../geometry/transform2d';
import {
  beginCropDrag,
  cancelCropDrag,
  cropCommitChanges,
  cropEscapeChanges,
  cropFollowsDocument,
  resolveCropDrag,
  startCropMode,
  type CropDrag,
  type CropMode,
} from './cropDrag';
import {
  buildCropPanSnapCandidates,
  buildCropResizeSnapCandidates,
  buildFullImageTransformItem,
  buildImagePreviewItem,
  buildSourceTransformFromFullImageItem,
  panImageUnderCrop,
  resizeImageCrop,
} from './imageCropGeometry';
import { getShapeHandlePoints } from './solvers';
import { createResizeSession, createRotateSession } from './createSession';
import { resolveInteractionSession } from './resolveSession';
import { NO_MODIFIERS, type Modifiers } from './modifiers';
import { getItemAABB } from '../../geometry/itemBounds';

const STAGE = { x: 0, y: 0, width: 1200, height: 800 };
// Its left edge, x = 520, is a line the frame's right edge (x = 500) can reach.
const SIBLING = createRectangleItem({ id: 'sibling', x: 520, y: 100, width: 50, height: 50 });
const CONTEXT = { siblingBoxes: [getItemAABB(SIBLING)], stageBounds: STAGE };
const ZOOM = { zoom: 1 };

const CTRL: Modifiers = { ...NO_MODIFIERS, ctrl: true };
const SHIFT: Modifiers = { ...NO_MODIFIERS, shift: true };
const ALT: Modifiers = { ...NO_MODIFIERS, alt: true };

/** A 200x150 frame onto a 300x225 picture, at (300,300), turned by `rotation`. */
function croppedImage(rotation: number, preserveAspectRatio: boolean): ImageCanvasItem {
  const item: ImageCanvasItem = {
    ...createImageItem({
      src: 'data:,',
      mimeType: 'image/png',
      originalWidth: 400,
      originalHeight: 300,
      x: 300,
      y: 300,
      width: 200,
      height: 150,
    }),
    id: 'picture',
    rotation,
    preserveAspectRatio,
  };
  return buildImagePreviewItem(item, { x: -40, y: -30, width: 300, height: 225, rotation: 0 });
}

const handleOf = (item: ImageCanvasItem, handle: ResizeHandle | 'rotater'): Point => getShapeHandlePoints(item)[handle];
const add = (point: Point, x: number, y: number): Point => ({ x: point.x + x, y: point.y + y });

function dragTo(mode: CropMode, drag: CropDrag, pointer: Point, modifiers: Modifiers) {
  return resolveCropDrag(mode, drag, pointer, modifiers, ZOOM);
}

describe('beginCropDrag', () => {
  const mode = startCropMode(croppedImage(0, true));

  it('starts a frame resize from a frame handle, keeping where on the handle it was pressed', () => {
    const press = add(handleOf(mode.previewItem, 'top-left'), 2, -1);
    const drag = beginCropDrag(mode, { kind: 'crop-frame-handle', handle: 'top-left' }, press, CONTEXT);

    expect(drag).toEqual({
      kind: 'crop-resize',
      base: mode.previewItem,
      handle: 'top-left',
      pointerOffset: { x: 2, y: -1 },
      snap: buildCropResizeSnapCandidates(mode.previewItem, CONTEXT.siblingBoxes, STAGE),
      guides: [],
    });
  });

  it('starts a pan from the picture', () => {
    const drag = beginCropDrag(mode, { kind: 'crop-image' }, { x: 350, y: 340 }, CONTEXT);

    expect(drag).toEqual({
      kind: 'crop-pan',
      base: mode.previewItem,
      pointerStart: { x: 350, y: 340 },
      snap: buildCropPanSnapCandidates(mode.previewItem, CONTEXT.siblingBoxes, STAGE),
      guides: [],
    });
  });

  it('starts a resize or a turn of the whole picture from its handles', () => {
    const press = handleOf(mode.fullImageItem, 'bottom-right');
    const resize = beginCropDrag(mode, { kind: 'crop-image-handle', handle: 'bottom-right' }, press, CONTEXT);
    expect(resize).toEqual({
      kind: 'crop-image',
      base: mode.previewItem,
      session: createResizeSession(mode.fullImageItem, 'bottom-right', press, buildSnapCandidates(CONTEXT.siblingBoxes, STAGE)),
      guides: [],
    });

    const rotater = handleOf(mode.fullImageItem, 'rotater');
    const turn = beginCropDrag(mode, { kind: 'crop-image-handle', handle: 'rotater' }, rotater, CONTEXT);
    expect(turn).toEqual({
      kind: 'crop-image',
      base: mode.previewItem,
      session: createRotateSession(mode.fullImageItem, rotater),
      guides: [],
    });
  });
});

// Each drag kind against the functions useCropSession composed by hand before
// resolveCropDrag, upright and turned, with no key, Ctrl and Shift.
describe('resolveCropDrag, against the composition it replaced', () => {
  const keys: Array<[string, Modifiers]> = [['no key', NO_MODIFIERS], ['Ctrl', CTRL], ['Shift', SHIFT]];
  const snapFor = (modifiers: Modifiers, candidates: ReturnType<typeof buildSnapCandidates>) =>
    modifiers.ctrl ? null : { candidates, threshold: SNAP_THRESHOLD };

  for (const rotation of [0, 30]) {
    for (const [name, modifiers] of keys) {
      it(`resizes the frame, at ${rotation} degrees with ${name}`, () => {
        const mode = startCropMode(croppedImage(rotation, true));
        const press = handleOf(mode.previewItem, 'middle-right');
        const drag = beginCropDrag(mode, { kind: 'crop-frame-handle', handle: 'middle-right' }, press, CONTEXT);
        const pointer = add(press, 16, 3);

        const next = dragTo(mode, drag, pointer, modifiers);
        const expected = resizeImageCrop({
          baseItem: mode.previewItem,
          handle: 'middle-right',
          pointer,
          pointerOffset: { x: 0, y: 0 },
          snap: snapFor(modifiers, buildCropResizeSnapCandidates(mode.previewItem, CONTEXT.siblingBoxes, STAGE)),
        });
        expect(next.mode).toEqual({ ...mode, previewItem: expected.previewItem, fullImageItem: expected.fullImageItem });
        expect(next.drag).toEqual({ ...drag, guides: expected.guides });
      });

      it(`pans the picture, at ${rotation} degrees with ${name}`, () => {
        const mode = startCropMode(croppedImage(rotation, true));
        const press = { x: 380, y: 360 };
        const drag = beginCropDrag(mode, { kind: 'crop-image' }, press, CONTEXT);
        const pointer = add(press, 37, -2);

        const next = dragTo(mode, drag, pointer, modifiers);
        const expected = panImageUnderCrop({
          baseItem: mode.previewItem,
          pointerStart: press,
          pointer,
          snap: snapFor(modifiers, buildCropPanSnapCandidates(mode.previewItem, CONTEXT.siblingBoxes, STAGE)),
        });
        expect(next.mode).toEqual({ ...mode, previewItem: expected.previewItem, fullImageItem: expected.fullImageItem });
        expect(next.drag).toEqual({ ...drag, guides: expected.guides });
      });

      for (const handle of ['bottom-right', 'rotater'] as const) {
        it(`${handle === 'rotater' ? 'turns' : 'resizes'} the whole picture, at ${rotation} degrees with ${name}`, () => {
          const mode = startCropMode(croppedImage(rotation, false));
          const press = handleOf(mode.fullImageItem, handle);
          const drag = beginCropDrag(mode, { kind: 'crop-image-handle', handle }, press, CONTEXT);
          if (drag.kind !== 'crop-image') throw new Error('Expected a picture drag.');
          const pointer = add(press, 37, 23);

          const next = dragTo(mode, drag, pointer, modifiers);
          const resolved = resolveInteractionSession(drag.session, pointer, modifiers, ZOOM);
          if (resolved.kind !== 'resize' && resolved.kind !== 'rotate') throw new Error('Expected a resize or a turn.');
          if (resolved.previewItem.kind !== 'image') throw new Error('Expected an image.');
          const fullImageItem = resolved.previewItem;
          const previewItem = buildImagePreviewItem(
            mode.previewItem,
            buildSourceTransformFromFullImageItem(mode.previewItem, fullImageItem),
          );
          expect(next.mode).toEqual({ ...mode, previewItem, fullImageItem });
          expect(next.drag).toEqual({ ...drag, guides: handle === 'rotater' ? [] : resolved.guides });
        });
      }
    }
  }
});

describe('resolveCropDrag', () => {
  it('snaps the frame to a line unless Ctrl is held; Shift changes nothing', () => {
    const mode = startCropMode(croppedImage(0, true));
    const press = handleOf(mode.previewItem, 'middle-right');
    const drag = beginCropDrag(mode, { kind: 'crop-frame-handle', handle: 'middle-right' }, press, CONTEXT);
    const pointer = add(press, 16, 0);

    const snapped = dragTo(mode, drag, pointer, NO_MODIFIERS);
    expect(snapped.mode.previewItem.x + snapped.mode.previewItem.width).toBeCloseTo(520, 9);
    expect(snapped.drag.guides).toContainEqual({ orientation: 'vertical', position: 520 });

    const free = dragTo(mode, drag, pointer, CTRL);
    expect(free.mode.previewItem.x + free.mode.previewItem.width).toBeCloseTo(516, 9);
    expect(free.drag.guides).toEqual([]);

    expect(dragTo(mode, drag, pointer, SHIFT)).toEqual(snapped);
  });

  it('snaps the frame within the threshold in screen pixels at the zoom, and not beyond it', () => {
    const mode = startCropMode(croppedImage(0, true));
    const press = handleOf(mode.previewItem, 'middle-right');
    const drag = beginCropDrag(mode, { kind: 'crop-frame-handle', handle: 'middle-right' }, press, CONTEXT);
    // The frame's right edge (500) dragged by `by`, the line at 520 that far off.
    const rightEdgeAt = (by: number, zoom: number) => {
      const next = resolveCropDrag(mode, drag, add(press, by, 0), NO_MODIFIERS, { zoom });
      return next.mode.previewItem.x + next.mode.previewItem.width;
    };

    // At zoom 1 the threshold is 8 canvas pixels: 5 off snaps.
    expect(rightEdgeAt(15, 1)).toBeCloseTo(520, 9);
    // At zoom 2 it is 4: 3 off snaps, 5 off does not.
    expect(rightEdgeAt(17, 2)).toBeCloseTo(520, 9);
    expect(rightEdgeAt(15, 2)).toBeCloseTo(515, 9);
    // At zoom 0.5 it is 16: 14 off snaps, 18 off does not.
    expect(rightEdgeAt(6, 0.5)).toBeCloseTo(520, 9);
    expect(rightEdgeAt(2, 0.5)).toBeCloseTo(502, 9);
  });

  it('keeps the picture in proportion under Shift', () => {
    const mode = startCropMode(croppedImage(0, false));
    const press = handleOf(mode.fullImageItem, 'bottom-right');
    const drag = beginCropDrag(mode, { kind: 'crop-image-handle', handle: 'bottom-right' }, press, CONTEXT);
    const pointer = add(press, 60, 5);

    const ratio = (item: ImageCanvasItem) => item.width / item.height;
    expect(ratio(dragTo(mode, drag, pointer, SHIFT).mode.fullImageItem)).toBeCloseTo(ratio(mode.fullImageItem), 9);
    expect(ratio(dragTo(mode, drag, pointer, NO_MODIFIERS).mode.fullImageItem)).not.toBeCloseTo(ratio(mode.fullImageItem), 3);
  });

  it('reads no Alt on a corner of the picture: Alt equals no key', () => {
    const mode = startCropMode(croppedImage(0, false));
    const press = handleOf(mode.fullImageItem, 'bottom-right');
    const drag = beginCropDrag(mode, { kind: 'crop-image-handle', handle: 'bottom-right' }, press, CONTEXT);
    if (drag.kind !== 'crop-image') throw new Error('Expected a picture drag.');
    const pointer = add(press, 60, 5);

    // Unmasked, Alt would make the corner drag proportional.
    expect(resolveInteractionSession(drag.session, pointer, ALT, ZOOM)).not.toEqual(
      resolveInteractionSession(drag.session, pointer, NO_MODIFIERS, ZOOM),
    );
    expect(dragTo(mode, drag, pointer, ALT)).toEqual(dragTo(mode, drag, pointer, NO_MODIFIERS));
  });

  it('turns the picture with no guides, in 22.5 degree steps under Shift, and Ctrl changes nothing', () => {
    const mode = startCropMode(croppedImage(0, true));
    const rotater = handleOf(mode.fullImageItem, 'rotater');
    const drag = beginCropDrag(mode, { kind: 'crop-image-handle', handle: 'rotater' }, rotater, CONTEXT);
    const pointer = add(rotater, 80, 45);

    const free = dragTo(mode, drag, pointer, NO_MODIFIERS);
    expect(free.drag.guides).toEqual([]);
    expect(free.mode.fullImageItem.rotation % 22.5).not.toBeCloseTo(0, 3);
    expect(dragTo(mode, drag, pointer, SHIFT).mode.fullImageItem.rotation % 22.5).toBeCloseTo(0, 9);
    expect(dragTo(mode, drag, pointer, CTRL)).toEqual(free);
  });

  it('starts every move from the press, and leaves the item crop mode found alone', () => {
    const mode = startCropMode(croppedImage(30, true));
    const press = handleOf(mode.previewItem, 'bottom-left');
    const drag = beginCropDrag(mode, { kind: 'crop-frame-handle', handle: 'bottom-left' }, press, CONTEXT);

    const first = dragTo(mode, drag, add(press, -9, 12), NO_MODIFIERS);
    const second = resolveCropDrag(first.mode, first.drag, add(press, 5, 4), NO_MODIFIERS, ZOOM);
    expect(second).toEqual(dragTo(mode, drag, add(press, 5, 4), NO_MODIFIERS));
    expect(second.mode.originalItem).toBe(mode.originalItem);
    expect(second.mode.itemId).toBe('picture');
  });
});

describe('crop mode around its drags', () => {
  it('starts from the image as drawn, its scale folded in', () => {
    const scaled = { ...croppedImage(0, true), scaleX: 2, scaleY: 0.5 };
    const mode = startCropMode(scaled);

    expect(mode.originalItem).toBe(scaled);
    expect(mode.previewItem).toMatchObject({ width: 400, height: 75, scaleX: 1, scaleY: 1 });
    expect(mode.fullImageItem).toEqual(buildFullImageTransformItem(mode.previewItem));
  });

  it('puts a dropped drag back where it started', () => {
    const mode = startCropMode(croppedImage(0, true));
    const drag = beginCropDrag(mode, { kind: 'crop-image' }, { x: 380, y: 360 }, CONTEXT);
    const moved = dragTo(mode, drag, { x: 330, y: 400 }, NO_MODIFIERS);

    expect(cancelCropDrag(moved.mode, moved.drag)).toEqual(mode);
  });

  it('follows the document copy of the image', () => {
    const mode = startCropMode(croppedImage(0, true));
    const edited = { ...mode.originalItem, x: 340, scaleX: 2 };
    const followed = cropFollowsDocument(mode, edited);

    expect(followed.originalItem).toBe(mode.originalItem);
    expect(followed.previewItem).toMatchObject({ x: 340, width: 400, scaleX: 1 });
    expect(followed.fullImageItem).toEqual(buildFullImageTransformItem(followed.previewItem));
  });

  it('commits nothing for a crop left alone, and the preview otherwise', () => {
    const mode = startCropMode(croppedImage(0, true));
    expect(cropCommitChanges(mode, mode.originalItem)).toBeNull();

    const drag = beginCropDrag(mode, { kind: 'crop-image' }, { x: 380, y: 360 }, CONTEXT);
    const moved = dragTo(mode, drag, { x: 330, y: 400 }, CTRL).mode;
    expect(cropCommitChanges(moved, mode.originalItem)).toMatchObject({ sourceTransform: moved.previewItem.sourceTransform });
    // Without the document's copy, against the item crop mode found.
    expect(cropCommitChanges(moved, null)).toEqual(cropCommitChanges(moved, mode.originalItem));
  });

  it('writes the geometry crop mode found back on Escape, only when the document has other geometry', () => {
    const mode = startCropMode(croppedImage(0, true));
    const original = mode.originalItem;

    expect(cropEscapeChanges(mode, original)).toBeNull();
    expect(cropEscapeChanges(mode, null)).toBeNull();
    // Another object with the same geometry, field by field.
    expect(cropEscapeChanges(mode, { ...original, crop: { ...original.crop }, name: 'Renamed' })).toBeNull();

    const cropped = { ...original, crop: { ...original.crop, width: original.crop.width - 10 } };
    expect(cropEscapeChanges(mode, cropped)).toEqual({
      x: original.x,
      y: original.y,
      width: original.width,
      height: original.height,
      rotation: original.rotation,
      crop: original.crop,
      sourceTransform: original.sourceTransform,
      scaleX: original.scaleX,
      scaleY: original.scaleY,
    });
  });

  // A possible change from before resolveCropDrag: the old code compared JSON.stringify of the two
  // geometries: equal values in another key order then counted as different,
  // and Escape wrote them back: an update that changed no value, for which the
  // reducer records no undo step, but which made the document a new object.
  it('writes nothing back on Escape for geometry equal value for value but with its keys in another order', () => {
    const mode = startCropMode(croppedImage(0, true));
    const original = mode.originalItem;
    const { crop, sourceTransform } = original;
    const reordered: ImageCanvasItem = {
      ...original,
      crop: { height: crop.height, width: crop.width, y: crop.y, x: crop.x },
      sourceTransform: {
        rotation: sourceTransform.rotation,
        height: sourceTransform.height,
        width: sourceTransform.width,
        y: sourceTransform.y,
        x: sourceTransform.x,
      },
    };
    expect(JSON.stringify(reordered.crop)).not.toBe(JSON.stringify(crop));
    expect(JSON.stringify(reordered.sourceTransform)).not.toBe(JSON.stringify(sourceTransform));

    expect(cropEscapeChanges(mode, reordered)).toBeNull();
  });
});
