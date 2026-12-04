import type { GuideLine } from '../../document/documentTypes';
import type { Point } from '../../geometry/transform2d';
import { contextChanged, refitFrame } from './gestureContext';
import { commitCrop, dropCropDrag, enterCrop, escapeCrop, moveCropDrag, releaseCropDrag } from './gestureCrop';
import { buildSelectedDrag, dragInputsOf } from './gestureDrags';
import {
  isCropDrag,
  isSession,
  type GestureContext,
  type GestureEffect,
  type GestureEvent,
  type GestureState,
  type PendingClick,
  type PointerSample,
  type StepResult,
} from './gestureTypes';
import {
  buildInteractionCommit,
  createMarqueeSession,
  currentSelectionSetSignature,
  getMarqueeSelection,
  ownedFrameForGroupCommit,
  resolveInteractionSession,
  type InteractionSession,
} from './interactionSession';
import type { Modifiers } from './modifiers';
import { leftSlop, stayedClick, vertexMoved } from './slop';

/*
 * The gesture machine (docs/reviews/e6-gesture-machine-types.md): `step` is
 * pure. It reads no clock, random source or store; what it needs of the
 * editor comes in `ctx`, and what it changes there goes out as effects. The
 * rules of each part are in files of their own beside it: the drags a press
 * builds (gestureDrags.ts), crop mode (gestureCrop.ts) and the editor's
 * changes (gestureContext.ts).
 */

export const IDLE_STATE: GestureState = {
  gesture: { kind: 'idle' },
  crop: null,
  frame: null,
  frameFittedTo: null,
  drilldownSource: null,
};

/**
 * The one empty list of guides: every empty report passes it, so whoever keeps
 * the guides as React state, starting from it, keeps one array while none show.
 */
export const NO_GUIDES: GuideLine[] = [];

/** The guides the gesture shows: a session's or a crop drag's. */
export function guidesOf(state: GestureState) {
  const { gesture } = state;
  return isSession(gesture) || isCropDrag(gesture) ? gesture.guides : NO_GUIDES;
}

const unchanged = (state: GestureState): StepResult => ({ state, effects: [], consumed: false });

const next = (state: GestureState, effects: GestureEffect[]): StepResult => ({ state, effects, consumed: false });

const idle = (state: GestureState): GestureState => ({ ...state, gesture: { kind: 'idle' } });

const isGroupSession = (gesture: GestureState['gesture']) =>
  gesture.kind === 'group-drag' || gesture.kind === 'group-resize' || gesture.kind === 'group-rotate';

/**
 * A gesture ended. When it was a group session, the frame is refitted now:
 * the refit waited for it.
 */
function ended(previous: GestureState, state: GestureState, ctx: GestureContext): GestureState {
  return isGroupSession(previous.gesture) ? refitFrame(state, ctx, true) : state;
}

/** A marquee selects what it touches as it is dragged; a move that touches the same nodes selects nothing. */
function marqueeEffects(session: InteractionSession, ctx: GestureContext): GestureEffect[] {
  if (session.kind !== 'marquee') return [];
  const nodeIds = getMarqueeSelection(session, ctx.document.nodes);
  return currentSelectionSetSignature(nodeIds) === currentSelectionSetSignature([...ctx.selectedNodeIds])
    ? []
    : [{ kind: 'select-exactly', nodeIds }];
}

function advance(state: GestureState, session: InteractionSession, pointer: Point, mods: Modifiers, ctx: GestureContext) {
  const resolved = resolveInteractionSession(session, pointer, mods, { zoom: ctx.viewport.zoom });
  return next({ ...state, gesture: resolved }, marqueeEffects(resolved, ctx));
}

function move(state: GestureState, at: PointerSample, mods: Modifiers, ctx: GestureContext): StepResult {
  const { gesture } = state;
  const { zoom } = ctx.viewport;
  if (isCropDrag(gesture)) {
    return state.crop ? moveCropDrag(state, state.crop, gesture, at, mods, ctx) : unchanged(state);
  }
  switch (gesture.kind) {
    case 'idle':
      return unchanged(state);
    case 'pending-marquee':
      return advance(state, createMarqueeSession(gesture.start), at.canvas, mods, ctx);
    case 'pending-click': {
      if (!leftSlop(gesture.start, at.canvas, zoom)) return unchanged(state);
      // Built now, not at the press: an undo while the button was held is
      // reflected (the undo gate does not count a pending press).
      const drag = buildSelectedDrag(dragInputsOf(state, ctx), gesture.dragOf.item, gesture.dragOf.nodeId, gesture.start);
      return drag ? advance(state, drag, at.canvas, mods, ctx) : next(idle(state), []);
    }
    default:
      // A pickup inside its slop stays where it was, keys included.
      if (
        (gesture.kind === 'drag' || gesture.kind === 'group-drag') &&
        gesture.pickup &&
        !gesture.leftClickSlop &&
        !leftSlop(gesture.pointerStart, at.canvas, zoom)
      ) {
        return unchanged(state);
      }
      return advance(state, gesture, at.canvas, mods, ctx);
  }
}

/** A session resolved and committed at `pointer` with the keys of its last move. */
function finish(state: GestureState, session: InteractionSession, pointer: Point, ctx: GestureContext): StepResult {
  const { zoom } = ctx.viewport;
  const resolved = resolveInteractionSession(session, pointer, session.modifiers, { zoom });
  const commit = buildInteractionCommit(resolved, {
    nodes: ctx.document.nodes,
    pointer,
    canvasBounds: ctx.scene.stageBounds,
    zoom,
  });
  const done = idle(state);
  switch (commit.kind) {
    case 'none':
      return next(done, []);
    case 'create':
      return next(done, [
        { kind: 'add-item', item: commit.item },
        { kind: 'set-tool', tool: commit.nextTool },
      ]);
    case 'marquee':
      // Always, even when the selection already matches: something else
      // (Escape, a shortcut) may have changed it during the drag.
      return next(done, [{ kind: 'select-exactly', nodeIds: commit.nodeIds }]);
    case 'group':
      // The frame belongs to the items the gesture transformed, as it leaves
      // them; the refit that waited for the session then looks at it once.
      return next(
        refitFrame({ ...done, frame: ownedFrameForGroupCommit(commit, ctx.scene.selectedItems) }, ctx, true),
        [{ kind: 'update-items', updates: commit.updates }],
      );
    case 'single-item': {
      const effects: GestureEffect[] = [{ kind: 'update-item', itemId: commit.itemId, changes: commit.changes }];
      // An edge "+" tap leaves the inserted vertex selected, and a click on a
      // vertex handle selects that vertex; a real drag leaves the
      // sub-selection as it was.
      if (
        resolved.kind === 'polygon-vertex' &&
        (resolved.insertedVertex || !vertexMoved(resolved.pointerStart, pointer, zoom))
      ) {
        effects.push({ kind: 'select-vertex', selection: { itemId: resolved.itemId, vertexIndex: resolved.vertexIndex } });
      }
      return next(done, effects);
    }
  }
}

/** A pending press released without a drag: its click takes effect. */
function click(state: GestureState, gesture: PendingClick): StepResult {
  if (gesture.click.kind === 'toggle') {
    return next(idle(state), [{ kind: 'toggle-select', nodeId: gesture.click.nodeId }]);
  }
  return next({ ...idle(state), drilldownSource: null }, [
    { kind: 'select-vertex', selection: null },
    { kind: 'select', nodeId: gesture.click.nodeId },
  ]);
}

function release(state: GestureState, at: PointerSample | null, mods: Modifiers, ctx: GestureContext): StepResult {
  const { gesture } = state;
  if (isCropDrag(gesture)) {
    return state.crop ? releaseCropDrag(state, state.crop, gesture, at, mods, ctx) : next(idle(state), []);
  }
  switch (gesture.kind) {
    case 'idle':
      return unchanged(state);
    case 'pending-marquee':
      return next(idle(state), []);
    case 'pending-click': {
      if (!at || stayedClick(gesture.start, at.canvas, ctx.viewport.zoom)) return click(state, gesture);
      const drag = buildSelectedDrag(dragInputsOf(state, ctx), gesture.dragOf.item, gesture.dragOf.nodeId, gesture.start);
      return drag ? finish(state, drag, at.canvas, ctx) : next(idle(state), []);
    }
    default:
      return finish(state, gesture, at ? at.canvas : gesture.pointerStart, ctx);
  }
}

/**
 * A gesture dropped as if it had not started (a lost release, a cancel):
 * nothing is committed, a marquee keeps the selection it has made, and a crop
 * drag goes back where it started, crop mode staying.
 */
function drop(state: GestureState, ctx: GestureContext): StepResult {
  const { gesture } = state;
  if (gesture.kind === 'idle') return unchanged(state);
  if (isCropDrag(gesture) && state.crop) return dropCropDrag(state, state.crop, gesture);
  return next(ended(state, idle(state), ctx), []);
}

/**
 * The next state of the gesture machine for one event, and the effects to
 * run on the editor, in order, after the state is stored.
 */
export function step(state: GestureState, event: GestureEvent, ctx: GestureContext): StepResult {
  switch (event.type) {
    case 'begin':
      // A crop drag exists only in crop mode.
      if (isCropDrag(event.gesture) && !state.crop) return unchanged(state);
      // Replaces the running gesture without resolving or committing it.
      return next({ ...state, gesture: event.gesture }, []);
    case 'move':
      // A move with no button held: the release was lost.
      return event.buttons === 0 ? drop(state, ctx) : move(state, event.at, event.mods, ctx);
    case 'release':
      return release(state, event.at, event.mods, ctx);
    case 'cancel':
      return drop(state, ctx);
    case 'key':
      return escapeCrop(state, event.inEditableField, ctx);
    case 'context-changed': {
      const followed = contextChanged(state, ctx);
      return followed === state ? unchanged(state) : next(followed, []);
    }
    case 'crop-enter':
      return enterCrop(state, event.itemId, ctx);
    case 'crop-commit':
      return commitCrop(state, ctx);
  }
}
