import type { GuideLine } from '../../document/documentTypes';
import type { Point } from '../../geometry/transform2d';
import { cancelGesture, contextChanged, dropGesture, refitFrame } from './gestureContext';
import { escapeCrop, moveCropDrag, releaseCropDrag } from './gestureCrop';
import { buildPendingDrag, dragInputsOf } from './gestureDrags';
import { press, pressTargetOf, withBareGenerator } from './gesturePress';
import { moveViewport, pressViewport, releaseViewport } from './gestureViewport';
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
import { buildInteractionCommit } from './commit';
import { createMarqueeSession, getMarqueeSelection } from './createSession';
import { currentSelectionSetSignature, ownedFrameForGroupCommit } from './selectionFrame';
import { resolveInteractionSession } from './resolveSession';
import { type InteractionSession } from './interactionSession';
import type { Modifiers } from './modifiers';
import { dropIfDragged } from './itemDoubleClick';
import { leftSlop, stayedClick, vertexMoved } from './slop';

/*
 * The gesture machine: `step` is
 * pure. It reads no clock, random source or store; what it needs of the
 * editor comes in `ctx`, and what it changes there goes out as effects. The
 * rules of each part are in files of their own beside it: the press decisions
 * (gesturePress.ts), the drags a press builds (gestureDrags.ts), crop mode
 * (gestureCrop.ts), the editor's changes (gestureContext.ts), and pan and
 * the zoom box (gestureViewport.ts).
 */

export const IDLE_STATE: GestureState = {
  gesture: { kind: 'idle' },
  crop: null,
  frame: null,
  frameFittedTo: null,
  drilldownSource: null,
  drillClick: null,
  lastItemPress: null,
  beforePress: null,
  lastSample: null,
  documentId: null,
};

/**
 * The one empty list of guides: every gesture that shows none gives it, so
 * the scene's guide layer keeps one array, and draws nothing new, while none
 * show.
 */
export const NO_GUIDES: GuideLine[] = [];

/** The guides the gesture shows: a session's or a crop drag's. */
export function guidesOf(state: GestureState) {
  const { gesture } = state;
  const guides = isSession(gesture) || isCropDrag(gesture) ? gesture.guides : NO_GUIDES;
  return guides.length === 0 ? NO_GUIDES : guides;
}

const unchanged = (state: GestureState): StepResult => ({ state, effects: [], consumed: false });

const next = (state: GestureState, effects: GestureEffect[]): StepResult => ({ state, effects, consumed: false });

const idle = (state: GestureState): GestureState => ({ ...state, gesture: { kind: 'idle' } });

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
  const viewportMove = moveViewport(state, at, ctx);
  if (viewportMove) return viewportMove;
  if (isCropDrag(gesture)) {
    return state.crop ? moveCropDrag(state, state.crop, gesture, at, mods, ctx) : unchanged(state);
  }
  switch (gesture.kind) {
    case 'idle':
      return unchanged(state);
    case 'pending-marquee':
      return advance(state, createMarqueeSession(gesture.start), at.canvas, mods, ctx);
    case 'pan':
    case 'zoom-box':
      // Moved by moveViewport above.
      return unchanged(state);
    case 'pending-click': {
      if (!leftSlop(gesture.start, at.canvas, zoom)) return unchanged(state);
      // Built now, not at the press: an undo while the button was held is
      // reflected (the undo gate does not count a pending press).
      const drag = buildPendingDrag(dragInputsOf(state, ctx), gesture.dragOf, gesture.start);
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
        // Typing goes into the new text's box, not to the tool keys.
        ...(commit.item.kind === 'text' ? [{ kind: 'edit-text' as const, itemId: commit.item.id, selectAll: true, afterPress: false }] : []),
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

function release(state: GestureState, at: PointerSample, mods: Modifiers, ctx: GestureContext): StepResult {
  const { gesture } = state;
  const viewportRelease = releaseViewport(state, at, ctx);
  if (viewportRelease) return viewportRelease;
  if (isCropDrag(gesture)) {
    return state.crop ? releaseCropDrag(state, state.crop, gesture, at, mods, ctx) : next(idle(state), []);
  }
  switch (gesture.kind) {
    case 'idle':
      return unchanged(state);
    case 'pending-marquee':
      return next(idle(state), []);
    case 'pan':
    case 'zoom-box':
      // Released by releaseViewport above.
      return unchanged(state);
    case 'pending-click': {
      if (stayedClick(gesture.start, at.canvas, ctx.viewport.zoom)) return click(state, gesture);
      const drag = buildPendingDrag(dragInputsOf(state, ctx), gesture.dragOf, gesture.start);
      return drag ? finish(state, drag, at.canvas, ctx) : next(idle(state), []);
    }
    default:
      return finish(state, gesture, at.canvas, ctx);
  }
}

/** The state after a move: a press the held pointer has dragged away from pairs with nothing. */
function withPairingMoved(state: GestureState, event: Extract<GestureEvent, { type: 'move' }>): GestureState {
  const kept = dropIfDragged(state.lastItemPress, { buttons: event.buttons, clientX: event.at.viewport.x, clientY: event.at.viewport.y });
  return kept === state.lastItemPress ? state : { ...state, lastItemPress: kept };
}

type PressEvent = Extract<GestureEvent, { type: 'press' }>;

/** The right button presses nothing (Pixi reports it as `rightdown`, which no target listens to). */
const RIGHT_BUTTON = 2;

/**
 * The press on the target it is decided on (pressTargetOf), after a press
 * that landed on nothing went to a generator under it (withBareGenerator).
 */
const decided = (state: GestureState, event: PressEvent, ctx: GestureContext): PressEvent => ({
  ...event,
  target: pressTargetOf(withBareGenerator(state, event.target, event.at.canvas, ctx), event.button, ctx.tool),
});

/**
 * A press that starts a gesture records the editor as the press found it,
 * for Escape (beforePress). A press that replaces a running gesture keeps
 * the record of the press that started the first: none of it was written.
 */
function recordBeforePress(state: GestureState, result: StepResult, ctx: GestureContext): StepResult {
  const started = result.state.gesture;
  if (started.kind === 'idle' || started === state.gesture) {
    return result;
  }
  const beforePress = state.beforePress ?? {
    selectedNodeIds: ctx.selectedNodeIds,
    vertexSelection: ctx.vertexSelection,
    frame: state.frame,
    frameFittedTo: state.frameFittedTo,
    crop: state.crop,
  };
  return { ...result, state: { ...result.state, beforePress } };
}

/** The gestures that read the keys on a move: the sessions but the marquee, and the crop drags. */
const readsKeys = (gesture: GestureState['gesture']) => (isSession(gesture) && gesture.kind !== 'marquee') || isCropDrag(gesture);

/** Where a session or a crop drag last was, with its keys, for a `keys` event to step it again there. */
function withLastSample(result: StepResult, at: PointerSample, mods: Modifiers): StepResult {
  return readsKeys(result.state.gesture) ? { ...result, state: { ...result.state, lastSample: { at, mods } } } : result;
}

const sameKeys = (a: Modifiers, b: Modifiers) => a.shift === b.shift && a.ctrl === b.ctrl && a.alt === b.alt && a.command === b.command;

/**
 * A modifier key went down or up (modifiers take effect at once, approved by
 * Mike 12-04): a session or a crop drag steps again at its last point with
 * the new keys, as a move there with them would. Every other gesture reads
 * no keys until it is one: a pending press, the marquee, a pan, and the zoom
 * box, whose direction Alt picks at the press. The same keys again step
 * nothing.
 */
function keysChanged(state: GestureState, mods: Modifiers, ctx: GestureContext): StepResult {
  const last = state.lastSample;
  if (!last || !readsKeys(state.gesture) || sameKeys(last.mods, mods)) {
    return unchanged(state);
  }
  const stepped = move(state, last.at, mods, ctx);
  return { ...stepped, state: { ...stepped.state, lastSample: { at: last.at, mods } } };
}

function stepEvent(state: GestureState, event: GestureEvent, ctx: GestureContext): StepResult {
  switch (event.type) {
    case 'press': {
      if (event.button === RIGHT_BUTTON) return unchanged(state);
      const pressed = decided(state, event, ctx);
      // A press the viewport takes (pan, the zoom box) goes no further.
      const result = pressViewport(state, pressed.target, pressed.at, pressed.button, pressed.mods.alt, pressed.pan, ctx) ?? press(state, pressed, ctx);
      return withLastSample(recordBeforePress(state, result, ctx), pressed.at, pressed.mods);
    }
    case 'move': {
      const moved = withPairingMoved(state, event);
      // A move with no button held: the release was lost.
      return event.buttons === 0 ? dropGesture(moved, ctx) : withLastSample(move(moved, event.at, event.mods, ctx), event.at, event.mods);
    }
    case 'keys':
      return keysChanged(state, event.mods, ctx);
    case 'release':
      return release(state, event.at, event.mods, ctx);
    case 'cancel':
      return dropGesture(state, ctx);
    case 'key':
      // A running gesture takes Escape first, whatever has the focus or is open.
      return state.gesture.kind === 'idle' ? escapeCrop(state, event.inEditableField, event.heldElsewhere, ctx) : cancelGesture(state, ctx);
    case 'context-changed': {
      const followed = contextChanged(state, ctx);
      return followed === state ? unchanged(state) : next(followed, []);
    }
  }
}

/**
 * The next state of the gesture machine for one event, and the effects to
 * run on the editor, in order, after the state is stored. A gesture that
 * ends leaves no record of its press, and a gesture that reads no keys no
 * last sample.
 */
export function step(state: GestureState, event: GestureEvent, ctx: GestureContext): StepResult {
  const result = stepEvent(state, event, ctx);
  const { gesture, beforePress, lastSample } = result.state;
  const staleBefore = gesture.kind === 'idle' && beforePress !== null;
  const staleSample = lastSample !== null && !readsKeys(gesture);
  if (!staleBefore && !staleSample) {
    return result;
  }
  return {
    ...result,
    state: { ...result.state, beforePress: staleBefore ? null : beforePress, lastSample: staleSample ? null : lastSample },
  };
}
