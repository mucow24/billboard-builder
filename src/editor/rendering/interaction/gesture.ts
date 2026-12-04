import type { CanvasItem, GuideLine, ProjectDocument } from '../../document/documentTypes';
import {
  collectLeafItems,
  getNodeById,
  hasLockedAncestor,
  isGroupNode,
  nodeHoldsLock,
} from '../../document/sceneGraph';
import { buildSnapCandidates } from '../../geometry/snapping';
import type { Point } from '../../geometry/transform2d';
import type {
  Gesture,
  GestureContext,
  GestureEffect,
  GestureEvent,
  GestureScene,
  GestureState,
  PendingClick,
  PointerSample,
  StepResult,
} from './gestureTypes';
import {
  buildInteractionCommit,
  buildRenderedRenderables,
  createDragSession,
  createGroupDragSession,
  createMarqueeSession,
  currentSelectionSetSignature,
  getMarqueeSelection,
  ownedFrameForGroupCommit,
  resolveInteractionSession,
  selectionFrameFor,
  type InteractionSession,
  type OwnedSelectionFrame,
  type SelectionFrame,
} from './interactionSession';
import type { Modifiers } from './modifiers';
import type { RenderableCanvasItem } from './renderAdapter';
import { getItemAABB, getSelectionRenderBounds } from './selectionGeometry';
import { leftSlop, stayedClick, vertexMoved } from './slop';

/*
 * The gesture machine (docs/reviews/e6-gesture-machine-types.md): `step` is
 * pure. It reads no clock, random source or store; what it needs of the
 * editor comes in `ctx`, and what it changes there goes out as effects.
 */

export const IDLE_STATE: GestureState = { gesture: { kind: 'idle' }, frame: null, drilldownSource: null };

/**
 * The one empty list of guides: every empty report passes it, so whoever keeps
 * the guides as React state, starting from it, keeps one array while none show.
 */
export const NO_GUIDES: GuideLine[] = [];

const SESSION_KINDS = new Set<Gesture['kind']>([
  'create',
  'drag',
  'resize',
  'rotate',
  'polygon-vertex',
  'marquee',
  'group-drag',
  'group-resize',
  'group-rotate',
]);

export function isSession(gesture: Gesture): gesture is InteractionSession {
  return SESSION_KINDS.has(gesture.kind);
}

/** The guides the gesture shows. */
export function guidesOf(state: GestureState) {
  return isSession(state.gesture) ? state.gesture.guides : [];
}

// ---------------------------------------------------------------------------
// The editor as the drag builders read it

/** What the drag builders read: the scene, the items as drawn, the selection's frame. */
export interface DragInputs {
  document: ProjectDocument;
  selectedNodeIds: readonly string[];
  scene: GestureScene;
  renderedItems: RenderableCanvasItem[];
  activeSelectionFrame: SelectionFrame | null;
  /** The selection is locked, or holds a generator: nothing in it moves. */
  selectionFixed: boolean;
}

/** The selection's frames, from the frame kept for it and the items as drawn. */
export function selectionFramesOf(scene: GestureScene, frame: OwnedSelectionFrame | null, renderedItems: RenderableCanvasItem[]) {
  // Only a frame made for the items selected now: one kept from another
  // selection would lend it that selection's rotation.
  const selectionFrame = selectionFrameFor(
    frame,
    currentSelectionSetSignature(scene.selectedItems.map((item) => item.id)),
  );
  const renderedSelectedItems = renderedItems.filter((item) => scene.selectedLeafIdSet.has(item.id));
  const renderedGroupBounds = getSelectionRenderBounds(renderedSelectedItems);
  const renderedSelectionFrame =
    renderedSelectedItems.length <= 1
      ? null
      : selectionFrame ?? (renderedGroupBounds ? { bounds: renderedGroupBounds, rotation: 0 } : null);
  const activeSelectionFrame =
    renderedSelectionFrame ?? (scene.groupBounds ? { bounds: scene.groupBounds, rotation: 0 } : null);
  return { renderedSelectedItems, renderedGroupBounds, renderedSelectionFrame, activeSelectionFrame };
}

/**
 * A selection is locked when any lock sits on, under or around a selected
 * node; a generator always fills the canvas. Either way nothing in it moves.
 */
export function selectionFixedOf(document: ProjectDocument, scene: GestureScene) {
  const locked = scene.selectedNodes.some(
    (node) => nodeHoldsLock(node) || hasLockedAncestor(document.nodes, node.id),
  );
  return locked || scene.selectedItems.some((item) => item.kind === 'generator');
}

/** The items as drawn now: the gesture's preview, and the crop preview, over the scene. */
function renderedItemsOf(state: GestureState, ctx: GestureContext): RenderableCanvasItem[] {
  const rendered = buildRenderedRenderables(ctx.scene.renderables, isSession(state.gesture) ? state.gesture : null);
  const crop = ctx.cropPreview;
  return crop ? rendered.map((item) => (item.id === crop.id ? { ...item, ...crop } : item)) : rendered;
}

function dragInputsOf(state: GestureState, ctx: GestureContext): DragInputs {
  const renderedItems = renderedItemsOf(state, ctx);
  return {
    document: ctx.document,
    selectedNodeIds: ctx.selectedNodeIds,
    scene: ctx.scene,
    renderedItems,
    activeSelectionFrame: selectionFramesOf(ctx.scene, state.frame, renderedItems).activeSelectionFrame,
    selectionFixed: selectionFixedOf(ctx.document, ctx.scene),
  };
}

// The lines a gesture snaps to: the stage's, and those of the items it does
// not move. Built once, at the press, and carried in the session.
const snapAmong = (scene: GestureScene, siblings: CanvasItem[]) =>
  buildSnapCandidates(siblings.map(getItemAABB), scene.stageBounds);

function groupDragForNode(inputs: DragInputs, nodeId: string, pointer: Point) {
  const node = getNodeById(inputs.document.nodes, nodeId);
  if (!node || !isGroupNode(node)) {
    return null;
  }
  const groupItems = collectLeafItems(node);
  const groupLeafIds = new Set(groupItems.map((groupItem) => groupItem.id));
  const groupRenderBounds = getSelectionRenderBounds(
    inputs.renderedItems.filter((renderedItem) => groupLeafIds.has(renderedItem.id)),
  );
  return createGroupDragSession(pointer, {
    selectedItems: groupItems,
    snap: snapAmong(inputs.scene, inputs.scene.orderedItems.filter((entry) => !groupLeafIds.has(entry.id))),
    activeSelectionFrame: groupRenderBounds ? { bounds: groupRenderBounds, rotation: 0 } : null,
  });
}

const singleDrag = (inputs: DragInputs, item: CanvasItem, pointer: Point) =>
  createDragSession(item, pointer, snapAmong(inputs.scene, inputs.scene.orderedItems.filter((entry) => entry.id !== item.id)));

const selectionDrag = (inputs: DragInputs, pointer: Point) =>
  createGroupDragSession(pointer, {
    selectedItems: inputs.scene.selectedItems,
    snap: snapAmong(inputs.scene, inputs.scene.orderedItems.filter((entry) => !inputs.scene.selectedLeafIdSet.has(entry.id))),
    activeSelectionFrame: inputs.activeSelectionFrame,
  });

/** The drag of a press on the selection (or inside the one selected group), or null when it may not move. */
export function buildSelectedDrag(inputs: DragInputs, item: CanvasItem, selectionNodeId: string, pointer: Point) {
  const { document, scene } = inputs;
  if (item.kind === 'generator' || inputs.selectionFixed) return null;
  const selectedNode = inputs.selectedNodeIds.length === 1 ? getNodeById(document.nodes, inputs.selectedNodeIds[0]) : null;
  const selectedGroupNodeId = selectedNode && isGroupNode(selectedNode) ? selectedNode.id : null;
  if (selectedGroupNodeId && scene.renderableByLeafId.get(item.id)?.groupPath.includes(selectedGroupNodeId)) {
    return scene.selectedItems.length > 1 ? selectionDrag(inputs, pointer) : singleDrag(inputs, item, pointer);
  }
  if (!scene.selectedIdSet.has(selectionNodeId)) {
    return null;
  }
  if (scene.selectedItems.length > 1) {
    return selectionDrag(inputs, pointer);
  }
  if (selectionNodeId === item.id) {
    return singleDrag(inputs, item, pointer);
  }
  return groupDragForNode(inputs, selectionNodeId, pointer);
}

/**
 * A pickup drag selects `selectionNodeId` and moves it in one gesture, so it
 * refuses whatever that node, once selected, would refuse: a locked node, one
 * inside a locked group, or one holding a locked group, a locked item or a
 * generator.
 */
export function buildPickupDrag(inputs: DragInputs, item: CanvasItem, selectionNodeId: string, pointer: Point) {
  const { document } = inputs;
  if (item.kind === 'generator' || item.locked) return null;
  const node = getNodeById(document.nodes, selectionNodeId);
  if (
    !node ||
    nodeHoldsLock(node) ||
    hasLockedAncestor(document.nodes, selectionNodeId) ||
    collectLeafItems(node).some((leaf) => leaf.kind === 'generator')
  ) {
    return null;
  }
  const drag = selectionNodeId === item.id ? singleDrag(inputs, item, pointer) : groupDragForNode(inputs, selectionNodeId, pointer);
  return drag ? { ...drag, pickup: true } : null;
}

// ---------------------------------------------------------------------------
// step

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
  const ended = idle(state);
  switch (commit.kind) {
    case 'none':
      return next(ended, []);
    case 'create':
      return next(ended, [
        { kind: 'add-item', item: commit.item },
        { kind: 'set-tool', tool: commit.nextTool },
      ]);
    case 'marquee':
      // Always, even when the selection already matches: something else
      // (Escape, a shortcut) may have changed it during the drag.
      return next(ended, [{ kind: 'select-exactly', nodeIds: commit.nodeIds }]);
    case 'group':
      // The frame belongs to the items the gesture transformed, as it leaves them.
      return next(
        { ...ended, frame: ownedFrameForGroupCommit(commit, ctx.scene.selectedItems) },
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
      return next(ended, effects);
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

function release(state: GestureState, at: PointerSample | null, ctx: GestureContext): StepResult {
  const { gesture } = state;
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
 * The next state of the gesture machine for one event, and the effects to
 * run on the editor, in order, after the state is stored.
 */
export function step(state: GestureState, event: GestureEvent, ctx: GestureContext): StepResult {
  switch (event.type) {
    case 'begin':
      // Replaces the running gesture without resolving or committing it.
      return next({ ...state, gesture: event.gesture }, []);
    case 'move':
      // A move with no button held: the release was lost.
      if (event.buttons === 0) {
        return state.gesture.kind === 'idle' ? unchanged(state) : next(idle(state), []);
      }
      return move(state, event.at, event.mods, ctx);
    case 'release':
      return release(state, event.at, ctx);
    case 'cancel':
      // Dropped as if it had not started: nothing is committed, and a
      // marquee keeps the selection it has made.
      return state.gesture.kind === 'idle' ? unchanged(state) : next(idle(state), []);
  }
}
