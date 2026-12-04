import { cropFollowsDocument } from './cropDrag';
import type { GestureContext, GestureState } from './gestureTypes';
import { isCropDrag } from './gestureTypes';
import { nextOwnedSelectionFrame } from './interactionSession';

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
    return { ...state, crop: null, gesture: { kind: 'idle' } };
  }
  // A document change during a crop drag is followed at the next change after it.
  if (isCropDrag(state.gesture) || documentItem === crop.sourceItem) {
    return state;
  }
  return { ...state, crop: cropFollowsDocument(crop, documentItem) };
}

/** The state once the editor's change has been followed; the same object when no rule ran. */
export function contextChanged(state: GestureState, ctx: GestureContext): GestureState {
  return cropFollows(refitFrame(createEnds(state, ctx), ctx, false), ctx);
}
