import type { PolygonVertexSelection } from '../../core/editorState';
import { cancelCropDrag, cropFollowsDocument } from './cropDrag';
import { afterCropMode, dropCropDrag } from './gestureCrop';
import type { GestureContext, GestureEffect, GestureState, StepResult } from './gestureTypes';
import { isCropDrag } from './gestureTypes';
import { zoomBoxFollowsTool } from './gestureViewport';
import { nextOwnedSelectionFrame } from './selectionFrame';

/*
 * context-changed (docs/reviews/e6-gesture-machine-types.md, section 2): the
 * rules that follow the editor as it changes under the machine. Each compares
 * a value of the context with what the state recorded, by identity, and runs
 * only when they differ; when no rule runs the state object is returned as it
 * was, so the hook stores nothing.
 */

const isGroupSession = (state: GestureState) =>
  state.gesture.kind === 'group-drag' || state.gesture.kind === 'group-resize' || state.gesture.kind === 'group-rotate';

/**
 * Rule 2, the frame refit: the selection's frame fitted to the selected items
 * as they are now. It waits while a group session runs; step also calls it
 * when one ends, after a release has set the commit's frame, whose
 * `awaitsCommit` absorbs the one look at the document before the commit.
 */
export function refitFrame(state: GestureState, ctx: GestureContext, sessionEnded: boolean): GestureState {
  const { selectedItems } = ctx.scene;
  // A group session's end refits whatever the items: that is the refit that waited.
  if ((!sessionEnded && selectedItems === state.frameFittedTo) || isGroupSession(state)) {
    return state;
  }
  // One item or none has no frame; with none to clear, nothing changes.
  if (selectedItems.length <= 1 && state.frame === null) {
    return state;
  }
  // Its rotation follows the same items when they have moved or turned
  // together (a nudge, an undo or redo) and stays through a resize; once an
  // item has been turned on its own, or for other items, the frame is upright.
  const frame = selectedItems.length <= 1 ? null : nextOwnedSelectionFrame(state.frame, selectedItems);
  return { ...state, frame, frameFittedTo: selectedItems };
}

/**
 * A gesture dropped as if it had not started (a lost release, a cancel, a
 * press that drops what runs): nothing is committed, a marquee keeps the
 * selection it has made, and a crop drag goes back where it started, crop
 * mode staying. A group session's end refits the frame: the refit waited.
 */
export function dropGesture(state: GestureState, ctx: GestureContext): StepResult {
  if (state.gesture.kind === 'idle') return { state, effects: [], consumed: false };
  if (isCropDrag(state.gesture) && state.crop) return dropCropDrag(state, state.crop, state.gesture);
  const idle: GestureState = { ...state, gesture: { kind: 'idle' } };
  return { state: isGroupSession(state) ? refitFrame(idle, ctx, true) : idle, effects: [], consumed: false };
}

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, index) => id === b[index]);

const sameVertex = (a: PolygonVertexSelection | null, b: PolygonVertexSelection | null) =>
  a === b || (a !== null && b !== null && a.itemId === b.itemId && a.vertexIndex === b.vertexIndex);

/**
 * Crop mode after an Escape: a crop drag goes back to where it started; crop
 * mode that the press ended (a press on another item writes the preview,
 * which every crop drag's release has already written, so nothing, and starts
 * that item's drag) comes back, unless its image has left the document since.
 */
function cropAfterCancel(state: GestureState, ctx: GestureContext): GestureState['crop'] {
  const { gesture, crop, beforePress } = state;
  if (isCropDrag(gesture) && crop) {
    return cancelCropDrag(crop, gesture);
  }
  const ended = crop === null ? beforePress?.crop ?? null : null;
  if (!ended) {
    return crop;
  }
  const image = ctx.scene.orderedItems.find((item) => item.id === ended.itemId);
  return image?.kind === 'image' ? ended : null;
}

/**
 * Escape during a gesture (approved by Mike 12-04): everything goes back as
 * it was before the press, with no undo step. Nothing is committed; the
 * selection, the polygon vertex selected, the multi-selection's frame and
 * crop mode the press found come back; a pan goes back to where it started;
 * a crop drag goes back to where it started, crop mode staying; a create
 * session adds nothing and the tool stays. The press pairs with nothing, and
 * nothing before it pairs across it. Consumed. The button still held does
 * nothing more: with the gesture idle its moves and release step nothing.
 */
export function cancelGesture(state: GestureState, ctx: GestureContext): StepResult {
  const { gesture, beforePress } = state;
  const effects: GestureEffect[] = [];
  if (gesture.kind === 'pan') {
    effects.push({ kind: 'set-pan', pan: gesture.startPan });
  }
  if (beforePress && !sameIds(beforePress.selectedNodeIds, ctx.selectedNodeIds)) {
    effects.push({ kind: 'select-exactly', nodeIds: [...beforePress.selectedNodeIds] });
  }
  if (beforePress && !sameVertex(beforePress.vertexSelection, ctx.vertexSelection)) {
    effects.push({ kind: 'select-vertex', selection: beforePress.vertexSelection });
  }
  const crop = cropAfterCancel(state, ctx);
  const frame = beforePress ? { frame: beforePress.frame, frameFittedTo: beforePress.frameFittedTo } : {};
  return {
    state: { ...state, ...frame, crop, gesture: { kind: 'idle' }, beforePress: null, lastItemPress: null, drillClick: null },
    effects,
    consumed: true,
  };
}

/** Rule 1: a create session ends, adding nothing, when the tool is no longer one that creates. */
function createEnds(state: GestureState, ctx: GestureContext): GestureState {
  const toolEndsCreate = ctx.tool === 'select' || ctx.tool === 'pan' || ctx.tool === 'zoom';
  return state.gesture.kind === 'create' && toolEndsCreate ? { ...state, gesture: { kind: 'idle' } } : state;
}

/**
 * Rules 3 and 4: crop mode follows the document's copy of its image when that
 * changes between drags (an edit in the properties panel, undo), and ends
 * when the image is gone, writing nothing back.
 */
function cropFollows(state: GestureState, ctx: GestureContext): GestureState {
  const { crop } = state;
  if (!crop) {
    return state;
  }
  const documentItem = ctx.scene.orderedItems.find((item) => item.id === crop.itemId);
  if (documentItem?.kind !== 'image') {
    return { ...state, crop: null, gesture: afterCropMode(state) };
  }
  // A document change during a crop drag is followed at the next change after it.
  if (isCropDrag(state.gesture) || documentItem === crop.sourceItem) {
    return state;
  }
  return { ...state, crop: cropFollowsDocument(crop, documentItem) };
}

/**
 * Rule 5: a switch to another document drops the gesture, as a lost release
 * does, so its preview and guides go with it. A state that follows no
 * document (null) is left alone.
 */
function documentSwitchDrops(state: GestureState, ctx: GestureContext): GestureState {
  if (state.documentId === null || state.documentId === ctx.documentId) {
    return state;
  }
  return { ...dropGesture(state, ctx).state, documentId: ctx.documentId };
}

/** The state once the editor's change has been followed; the same object when no rule ran. */
export function contextChanged(state: GestureState, ctx: GestureContext): GestureState {
  const followed = documentSwitchDrops(state, ctx);
  return zoomBoxFollowsTool(cropFollows(refitFrame(createEnds(followed, ctx), ctx, false), ctx), ctx);
}
