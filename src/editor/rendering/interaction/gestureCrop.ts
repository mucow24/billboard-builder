import {
  cancelCropDrag,
  cropCommitChanges,
  cropEscapeChanges,
  resolveCropDrag,
  startCropMode,
  type CropDrag,
  type CropMode,
} from './cropDrag';
import type { GestureContext, GestureEffect, GestureState, PointerSample, StepResult } from './gestureTypes';
import type { Modifiers } from './modifiers';

/*
 * Crop mode in the gesture machine (docs/reviews/e6-gesture-machine-types.md,
 * sections 2 and 3, E8b): its drags move and end here, and Escape, a commit
 * or the image going away ends crop mode. A crop drag exists only while crop
 * mode does: every event that ends crop mode sets the gesture to idle.
 */

const result = (state: GestureState, effects: GestureEffect[], consumed: boolean): StepResult => ({ state, effects, consumed });

const documentItemOf = (crop: CropMode, ctx: GestureContext) =>
  ctx.scene.orderedItems.find((item) => item.id === crop.itemId) ?? null;

/** The update that writes crop mode's preview to the document, if it changes anything. */
function writePreview(crop: CropMode, ctx: GestureContext): GestureEffect[] {
  const changes = cropCommitChanges(crop, documentItemOf(crop, ctx));
  return changes ? [{ kind: 'update-item', itemId: crop.itemId, changes }] : [];
}

/** A crop drag at a move: resolved from its base with the move's keys. */
export function moveCropDrag(state: GestureState, crop: CropMode, drag: CropDrag, at: PointerSample, mods: Modifiers, ctx: GestureContext): StepResult {
  const next = resolveCropDrag(crop, drag, at.canvas, mods, { zoom: ctx.viewport.zoom });
  if (next.mode === crop && next.drag === drag) {
    return result(state, [], false);
  }
  return result({ ...state, crop: next.mode, gesture: next.drag }, [], false);
}

/**
 * A crop drag's release: resolved at the point with the release's own Ctrl
 * and Shift, then written to the document; crop mode stays.
 */
export function releaseCropDrag(state: GestureState, crop: CropMode, drag: CropDrag, at: PointerSample, mods: Modifiers, ctx: GestureContext): StepResult {
  const { mode } = resolveCropDrag(crop, drag, at.canvas, mods, { zoom: ctx.viewport.zoom });
  return result({ ...state, crop: mode, gesture: { kind: 'idle' } }, writePreview(mode, ctx), false);
}

/** A crop drag dropped (a lost release, a cancel): back where it started, crop mode stays. */
export function dropCropDrag(state: GestureState, crop: CropMode, drag: CropDrag): StepResult {
  return result({ ...state, crop: cancelCropDrag(crop, drag), gesture: { kind: 'idle' } }, [], false);
}

/**
 * Escape in crop mode leaves it with the image as it was on the way in, and is
 * consumed. A running crop drag is not resolved. In a text field, or outside
 * crop mode, Escape is not crop's; nor while a popover, a menu or a dialog
 * takes it, which closes first (decided by Mike, 2026-12-04): a second Escape
 * then leaves crop mode.
 */
export function escapeCrop(state: GestureState, inEditableField: boolean, heldElsewhere: boolean, ctx: GestureContext): StepResult {
  const { crop } = state;
  if (!crop || inEditableField || heldElsewhere) {
    return result(state, [], false);
  }
  const changes = cropEscapeChanges(crop, documentItemOf(crop, ctx));
  const effects: GestureEffect[] = changes ? [{ kind: 'update-item', itemId: crop.itemId, changes }] : [];
  return result({ ...state, crop: null, gesture: afterCropMode(state) }, effects, true);
}

/**
 * The gesture once crop mode ends: a pan or a zoom box runs on, as it did
 * before they were the machine's (the view's, outside crop mode); a crop
 * drag ends with crop mode.
 */
export function afterCropMode(state: GestureState): GestureState['gesture'] {
  const { gesture } = state;
  return gesture.kind === 'pan' || gesture.kind === 'zoom-box' ? gesture : { kind: 'idle' };
}

/** The crop overlay's double-press: the preview as it stands (a running drag's last move included) is written, and crop mode ends. */
export function commitCrop(state: GestureState, ctx: GestureContext): StepResult {
  const { crop } = state;
  if (!crop) {
    return result(state, [], false);
  }
  return result({ ...state, crop: null, gesture: { kind: 'idle' } }, writePreview(crop, ctx), false);
}

/**
 * Crop mode on the document's image of that id, as it is now. Whatever
 * gesture runs is dropped. Not an image (or gone): nothing happens.
 */
export function enterCrop(state: GestureState, itemId: string, ctx: GestureContext): StepResult {
  const item = ctx.scene.orderedItems.find((entry) => entry.id === itemId);
  if (item?.kind !== 'image') {
    return result(state, [], false);
  }
  return result({ ...state, crop: startCropMode(item), gesture: { kind: 'idle' } }, [], false);
}
