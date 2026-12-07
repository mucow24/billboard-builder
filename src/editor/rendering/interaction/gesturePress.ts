import type { CanvasItem } from '../../document/documentTypes';
import { getNextDrilldownNodeId, getNodeById, hasLockedAncestor, isGroupNode } from '../../document/sceneGraph';
import type { Point } from '../../geometry/transform2d';
import { beginCropDrag } from './cropDrag';
import { dropGesture } from './gestureContext';
import { commitCrop, enterCrop } from './gestureCrop';
import { buildPickupDrag, buildSelectedDrag, dragInputsOf, renderedItemsOf, snapAmong, type DragInputs } from './gestureDrags';
import {
  isSession,
  type DrillClick,
  type GestureContext,
  type GestureEffect,
  type GestureEvent,
  type GestureState,
  type PendingClick,
  type PressTarget,
  type StepResult,
} from './gestureTypes';
import { isCreateTool } from './createdItem';
import {
  getGroupDescendantAtPoint,
  getItemsAtPoint,
  getSelectionCycleTargetAtPoint,
  resolveCoveredSelectionPress,
} from './interactionHitTesting';
import { createCreateSession, createGroupResizeSession, createGroupRotateSession, createPolygonEdgeInsertSession, createPolygonVertexSession, createResizeSession, createRotateSession } from './createSession';
import { type InteractionSession } from './interactionSession';
import { cyclesSelection, togglesSelection } from './modifiers';
import { DOUBLE_CLICK_MAX_POINTER_DELTA, DOUBLE_CLICK_MS, pairPress, type ItemPress } from './itemDoubleClick';
import { getItemAABB } from '../../geometry/itemBounds';
import { generatorUnderBarePoint } from './generatorHitMap';

/*
 * The press decisions of the gesture machine: what a press on the canvas, an item, a handle or crop mode's frame
 * starts, and what an item's double-click does. Each is today's press handler
 * of useCanvasInteraction.ts transliterated, its checks in the order
 * they were made (lock, generator, covered selection, shift, crop). Every hit
 * test reads the items as drawn, crop mode's preview included
 * (renderedItemsOf). The items come from the context by id.
 */

type PressEvent = Extract<GestureEvent, { type: 'press' }>;

const result = (state: GestureState, effects: GestureEffect[]): StepResult => ({ state, effects, consumed: false });

const unchanged = (state: GestureState) => result(state, []);

/** The state with the gesture replaced, as a press replaces whatever ran, without resolving it. */
const starting = (state: GestureState, gesture: GestureState['gesture']) => result({ ...state, gesture }, []);

/** A pending click is dropped; any other gesture goes on. */
const withoutPendingClick = (state: GestureState): GestureState =>
  state.gesture.kind === 'pending-click' ? { ...state, gesture: { kind: 'idle' } } : state;

const isItemLocked = (item: CanvasItem, ctx: GestureContext) => item.locked || hasLockedAncestor(ctx.document.nodes, item.id);

/**
 * Whether a press on `itemId` of `groupId` completes the drill `last` began:
 * the same group and item, the left button both times, within the canvas's
 * one double-click limit of the first (under 400 ms, at most 6 px).
 */
function completesDrill(last: DrillClick | null, groupId: string, itemId: string, event: PressEvent): boolean {
  return Boolean(
    last &&
      last.groupId === groupId &&
      last.itemId === itemId &&
      last.button === 0 &&
      event.button === 0 &&
      event.at.timeMs - last.timeMs < DOUBLE_CLICK_MS &&
      Math.hypot(event.at.viewport.x - last.viewport.x, event.at.viewport.y - last.viewport.y) <=
        DOUBLE_CLICK_MAX_POINTER_DELTA,
  );
}

/**
 * Alt-click: select through the stack of items under the pointer, locked and
 * covered ones included. Purely a selection: crop mode's preview is written,
 * whatever runs is dropped, and nothing starts. Null when nothing is under the
 * pointer.
 */
function cycleSelection(state: GestureState, point: Point, ctx: GestureContext): StepResult | null {
  const target = getSelectionCycleTargetAtPoint(renderedItemsOf(state, ctx.scene), ctx.selectedNodeIds, point, ctx.viewport.zoom);
  if (!target) {
    return null;
  }
  const effects: GestureEffect[] = [];
  let next = state;
  if (next.crop) {
    const committed = commitCrop(next, ctx);
    next = committed.state;
    effects.push(...committed.effects);
  }
  const dropped = dropGesture(next, ctx);
  effects.push(...dropped.effects, { kind: 'select-vertex', selection: null }, { kind: 'select', nodeId: target });
  return result({ ...dropped.state, drilldownSource: null, drillClick: null }, effects);
}

/** Whether a press on `item`, which a click selects as `nodeId`, lands on the selection or inside the one selected group. */
function isPressOnSelection(item: CanvasItem, nodeId: string, ctx: GestureContext) {
  if (ctx.scene.selectedIdSet.has(nodeId)) {
    return true;
  }
  if (ctx.selectedNodeIds.length !== 1) {
    return false;
  }
  const selectedNode = getNodeById(ctx.document.nodes, ctx.selectedNodeIds[0]);
  return Boolean(
    selectedNode && isGroupNode(selectedNode) && ctx.scene.renderableByLeafId.get(item.id)?.groupPath.includes(selectedNode.id),
  );
}

/**
 * What a native press on `itemId` leaves for the next press to pair with. The
 * viewport point stands for the client point: the canvas element's offset
 * cancels out of every distance the pairing measures.
 */
const itemPressOf = (itemId: string, nodeId: string, event: PressEvent): ItemPress => ({
  itemId,
  nodeId,
  at: event.at.timeMs,
  clientX: event.at.viewport.x,
  clientY: event.at.viewport.y,
  pressSerial: event.serial,
});

/** The state with the pairing record cleared: a double-click uses both its presses up. */
const withoutItemPress = (state: GestureState): GestureState => (state.lastItemPress === null ? state : { ...state, lastItemPress: null });

/** A press on an item's body. */
function pressItem(state: GestureState, target: Extract<PressTarget, { kind: 'item' }>, event: PressEvent, ctx: GestureContext): StepResult {
  const point = event.at.canvas;
  const { itemId, nodeId } = target;
  // An Alt-click cycles the selection: rapid ones must each count, never pair.
  let next: GestureState;
  if (event.mods.alt) {
    next = withoutItemPress(state);
  } else {
    const paired = pairPress(state.lastItemPress, itemPressOf(itemId, nodeId, event));
    if (paired.isDouble) {
      // The second press of a double-click is only that: no selection, pickup or drill record.
      return doubleClickItem(withoutItemPress(state), itemId, state.lastItemPress, ctx);
    }
    next = { ...state, lastItemPress: paired.last };
  }
  if (cyclesSelection(event.mods, event.button)) {
    const cycled = cycleSelection(next, point, ctx);
    if (cycled) {
      return cycled;
    }
  }
  // The rest reads the item as the document has it now (declared difference 4):
  // a press on an item that is gone starts nothing.
  const item = ctx.scene.orderedItems.find((entry) => entry.id === itemId);
  if (!item) {
    return unchanged(next);
  }
  const shift = togglesSelection(event.mods);
  // Built before crop mode is written: the items as they were drawn at the press.
  const inputs: DragInputs = dragInputsOf(next, ctx);
  // A plain press on an unselected item that covers the selection: a drag
  // from here moves the selection, so an item reached with Alt-click can be
  // dragged from where it is covered. A release without a drag selects the
  // pressed item. Shift and crop mode address the pressed item.
  if (!shift && !next.crop) {
    const covered = resolveCoveredSelectionPress(inputs.renderedItems, ctx.selectedNodeIds, itemId, point, ctx.viewport.zoom);
    const coveredItem = covered ? ctx.scene.orderedItems.find((entry) => entry.id === covered.item.id) : undefined;
    if (covered && coveredItem && buildSelectedDrag(inputs, coveredItem, covered.nodeId, point)) {
      return starting(
        { ...next, drilldownSource: null },
        { kind: 'pending-click', start: point, click: { kind: 'select', nodeId }, dragOf: { itemId: coveredItem.id, nodeId: covered.nodeId } },
      );
    }
  }
  const effects: GestureEffect[] = [];
  // Pressing a polygon's body (not a handle) drops its vertex sub-selection.
  if (item.kind === 'polygon') {
    effects.push({ kind: 'select-vertex', selection: null });
  }
  const selectedDrag = buildSelectedDrag(inputs, item, nodeId, point);
  if (next.crop && next.crop.itemId !== itemId) {
    const committed = commitCrop(next, ctx);
    next = committed.state;
    effects.push(...committed.effects);
  }
  const selected = ctx.scene.selectedIdSet.has(nodeId);
  // A toggle waits for the release, so a Shift-drag can still constrain the
  // move: a pending click, whose drag is built if the slop is left.
  const shiftToggle: PendingClick = { kind: 'pending-click', start: point, click: { kind: 'toggle', nodeId }, dragOf: { itemId, nodeId } };
  if (selectedDrag) {
    return result({ ...next, drilldownSource: null, gesture: shift && selected ? shiftToggle : selectedDrag }, effects);
  }
  // A press on a selection that cannot move (locked, or holding a generator)
  // leaves it as it is and starts nothing. Shift still takes the pressed node
  // out of the selection on release.
  if (inputs.selectionFixed && isPressOnSelection(item, nodeId, ctx)) {
    if (shift && selected) {
      return result({ ...next, drilldownSource: null, gesture: shiftToggle }, effects);
    }
    const dropped = dropGesture({ ...next, drilldownSource: null }, ctx);
    return result(dropped.state, [...effects, ...dropped.effects]);
  }
  if (shift && !selected) {
    return result({ ...withoutPendingClick(next), drilldownSource: null }, [...effects, { kind: 'toggle-select', nodeId }]);
  }
  // A pickup: the press selects the node, and a drag past the slop moves it.
  const pickup = buildPickupDrag(inputs, item, nodeId, point);
  const picked = pickup ? { ...next, gesture: pickup } : withoutPendingClick(next);
  return result({ ...picked, drilldownSource: null }, [...effects, { kind: 'select', nodeId }]);
}

type SurfaceDrill =
  | { kind: 'drilled'; result: StepResult }
  /** `onContent`: the press hit the descendant itself, not only its forgiving box. */
  | { kind: 'recorded'; state: GestureState; onContent: boolean };

/**
 * A press from the canvas surface on the content of the selected group (or of
 * the group the last such press was in): the second of two such presses
 * drills in; otherwise, with a group selected, the press is recorded as the
 * first. Null when the press is neither.
 */
function drillFromSurface(state: GestureState, event: PressEvent, ctx: GestureContext): SurfaceDrill | null {
  const point = event.at.canvas;
  const { nodes } = ctx.document;
  const selectedNode = ctx.selectedNodeIds.length === 1 ? getNodeById(nodes, ctx.selectedNodeIds[0]) : null;
  const selectedGroupId = selectedNode && isGroupNode(selectedNode) ? selectedNode.id : null;
  const last = state.drillClick;
  // The second press of a double-click drills into the group the first press
  // was in, though that press may have cleared the selection (see below).
  const drillGroupId = selectedGroupId ?? last?.groupId ?? null;
  const drilledItem = drillGroupId
    ? getGroupDescendantAtPoint(renderedItemsOf(state, ctx.scene), drillGroupId, point, ctx.viewport.zoom)
    : null;
  const nextNodeId = drillGroupId && drilledItem ? getNextDrilldownNodeId(nodes, drillGroupId, drilledItem.id) : null;
  if (!drillGroupId || !drilledItem || !nextNodeId || nextNodeId === drillGroupId) {
    return null;
  }
  if (completesDrill(last, drillGroupId, drilledItem.id, event)) {
    return {
      kind: 'drilled',
      result: result({ ...state, drillClick: null, drilldownSource: 'stage-surface' }, [{ kind: 'select', nodeId: nextNodeId }]),
    };
  }
  if (!selectedGroupId) {
    return null;
  }
  const drillClick: DrillClick = {
    groupId: selectedGroupId,
    itemId: drilledItem.id,
    timeMs: event.at.timeMs,
    viewport: event.at.viewport,
    button: event.button,
  };
  // A press on the descendant itself is a click on the group's content, which
  // keeps the group selected. A press that only lands in a straight line's
  // forgiving box, off its stroke, is on blank canvas: it clears the
  // selection and can start a marquee like any other, and counts only towards
  // a double-click.
  return {
    kind: 'recorded',
    state: { ...state, drillClick },
    onContent: getItemsAtPoint([drilledItem], point, ctx.viewport.zoom).length > 0,
  };
}

/** A press on the canvas, an item under another tool than Select, or nothing the stage names. */
function pressCanvas(state: GestureState, surface: boolean, event: PressEvent, ctx: GestureContext): StepResult {
  const point = event.at.canvas;
  const selectTool = ctx.tool === 'select';
  // Locked items take no pointer events, so an Alt-click over one arrives as
  // a canvas-surface press.
  const cycles = surface && selectTool && cyclesSelection(event.mods, event.button);
  // A middle press neither commits crop mode nor drills.
  const notMiddle = event.button !== 1;
  if (state.crop) {
    const cycled = cycles ? cycleSelection(state, point, ctx) : null;
    if (cycled) {
      return cycled;
    }
    if (surface && selectTool && notMiddle) {
      const committed = commitCrop(state, ctx);
      return result(committed.state, [...committed.effects, { kind: 'select', nodeId: null }]);
    }
    return unchanged(state);
  }
  if (state.gesture.kind === 'pending-click' || isSession(state.gesture)) {
    return unchanged(state);
  }
  // Past those, a press ends the item press a double-click would pair with.
  let next: GestureState = state.lastItemPress === null ? state : { ...state, lastItemPress: null };
  const cycled = cycles ? cycleSelection(next, point, ctx) : null;
  if (cycled) {
    return cycled;
  }
  if (surface && selectTool && notMiddle) {
    const drill = drillFromSurface(next, event, ctx);
    if (drill?.kind === 'drilled') {
      return drill.result;
    }
    if (drill?.onContent) {
      return result(drill.state, []);
    }
    next = drill ? drill.state : next;
  }
  if (!surface) {
    return unchanged(next);
  }
  next = withoutPendingClick(next);
  if (isCreateTool(ctx.tool)) {
    const session = createCreateSession(ctx.tool, point, snapAmong(ctx.scene, ctx.scene.orderedItems), event.newItemId);
    return result({ ...next, drilldownSource: null, gesture: session }, []);
  }
  if (selectTool) {
    // Every marquee starts from an empty selection and selects exactly what it
    // touches, Shift or not (CS-10 in docs/canvas-interaction-matrix.md is not
    // implemented).
    return result({ ...next, drilldownSource: null, gesture: { kind: 'pending-marquee', start: point } }, [
      { kind: 'select', nodeId: null },
    ]);
  }
  return result({ ...next, drilldownSource: null }, [{ kind: 'select', nodeId: null }]);
}

/**
 * A press on a transform handle: of one item, which starts from the item as
 * drawn now and nothing if it is gone, or of the selection.
 */
function pressHandle(state: GestureState, target: Extract<PressTarget, { kind: 'handle' }>, point: Point, ctx: GestureContext): StepResult {
  const { orderedItems, selectedItems, selectedLeafIdSet } = ctx.scene;
  if (target.owner === 'selection') {
    const inputs = dragInputsOf(state, ctx);
    if (inputs.selectionFixed) {
      return unchanged(state);
    }
    const session =
      target.handle === 'rotater'
        ? createGroupRotateSession(point, { selectedItems, activeSelectionFrame: inputs.activeSelectionFrame })
        : createGroupResizeSession(target.handle, point, {
            selectedItems,
            snap: snapAmong(ctx.scene, orderedItems.filter((entry) => !selectedLeafIdSet.has(entry.id))),
            activeSelectionFrame: inputs.activeSelectionFrame,
          });
    return session ? starting(state, session) : unchanged(state);
  }
  const { itemId } = target.owner;
  const item = renderedItemsOf(state, ctx.scene).find((entry) => entry.id === itemId);
  if (!item || isItemLocked(item, ctx) || item.kind === 'generator') {
    return unchanged(state);
  }
  return starting(
    state,
    target.handle === 'rotater'
      ? createRotateSession(item, point)
      : createResizeSession(item, target.handle, point, snapAmong(ctx.scene, orderedItems.filter((entry) => entry.id !== itemId))),
  );
}

/** A press on a polygon's vertex handle, or on an edge's "+", which inserts a vertex there. */
function pressPolygon(state: GestureState, target: Extract<PressTarget, { kind: 'vertex' | 'edge' }>, point: Point, ctx: GestureContext): StepResult {
  const item = renderedItemsOf(state, ctx.scene).find((entry) => entry.id === target.itemId);
  if (!item || item.kind !== 'polygon' || isItemLocked(item, ctx)) {
    return unchanged(state);
  }
  const snap = snapAmong(ctx.scene, ctx.scene.orderedItems.filter((entry) => entry.id !== item.id));
  const session: InteractionSession | null =
    target.kind === 'vertex'
      ? createPolygonVertexSession(item, target.index, point, snap)
      : createPolygonEdgeInsertSession(item, target.index, point, snap);
  return session ? starting(state, session) : unchanged(state);
}

/**
 * A press in crop mode on the frame's handles, the picture's handles or the
 * picture: a crop drag, its snap lines built now. A double-click on the
 * picture (a press on it paired as an item's) commits crop mode instead.
 */
function pressCrop(
  state: GestureState,
  target: Extract<PressTarget, { kind: 'crop-frame-handle' | 'crop-image-handle' | 'crop-image' }>,
  event: PressEvent,
  ctx: GestureContext,
): StepResult {
  const { crop } = state;
  if (!crop) {
    return unchanged(state);
  }
  let next = state;
  if (target.kind === 'crop-image') {
    const paired = pairPress(state.lastItemPress, itemPressOf(crop.itemId, crop.itemId, event));
    if (paired.isDouble) {
      return commitCrop(withoutItemPress(state), ctx);
    }
    next = { ...state, lastItemPress: paired.last };
  }
  const siblingBoxes = ctx.scene.orderedItems.filter((entry) => entry.id !== crop.itemId).map(getItemAABB);
  return starting(next, beginCropDrag(crop, target, event.at.canvas, { siblingBoxes, stageBounds: ctx.scene.stageBounds }));
}

const LEFT_BUTTON = 0;

/**
 * A press on the canvas goes to the top-most generator whose box holds it,
 * when one does: a generator takes the pointer only where it shows (its hit
 * area, generatorShowsAt), and over a part of it that shows nothing the
 * press went through it to what was under it, or here, to nothing. A locked
 * generator takes no press, as anywhere.
 */
export function withBareGenerator(state: GestureState, target: PressTarget, point: Point, ctx: GestureContext): PressTarget {
  if (target.kind !== 'canvas') return target;
  const generator = generatorUnderBarePoint(renderedItemsOf(state, ctx.scene), point, (item) => !isItemLocked(item, ctx));
  return generator ? { kind: 'item', itemId: generator.id, nodeId: generator.selectableNodeId } : target;
}

/**
 * The target a press is decided on. A press on an item under another tool
 * than Select is a press on the canvas surface, as if the item were not
 * there. A press with any button but the left on a handle, a vertex, an edge
 * or a crop target is a press on nothing the stage names: those targets take
 * only the left button (the middle one pans first, gestureViewport.ts).
 */
export function pressTargetOf(target: PressTarget, button: number, tool: GestureContext['tool']): PressTarget {
  switch (target.kind) {
    case 'canvas':
      return target;
    case 'item':
      return tool === 'select' ? target : { kind: 'canvas', surface: true };
    case 'handle':
    case 'vertex':
    case 'edge':
    case 'crop-frame-handle':
    case 'crop-image-handle':
    case 'crop-image':
      return button === LEFT_BUTTON ? target : { kind: 'canvas', surface: false };
  }
}

/** What a press starts, on the target `pressTargetOf` gave. */
export function press(state: GestureState, event: PressEvent, ctx: GestureContext): StepResult {
  const { target } = event;
  switch (target.kind) {
    case 'canvas':
      return pressCanvas(state, target.surface, event, ctx);
    case 'item':
      return pressItem(state, target, event, ctx);
    case 'handle':
      return pressHandle(state, target, event.at.canvas, ctx);
    case 'vertex':
    case 'edge':
      return pressPolygon(state, target, event.at.canvas, ctx);
    case 'crop-frame-handle':
    case 'crop-image-handle':
    case 'crop-image':
      return pressCrop(state, target, event, ctx);
  }
}

/**
 * An item's double-click, `first` its first press. It drills one level into
 * the item's group, from the selection or from what the first press selects
 * when that is the item itself; on a selected image that is neither locked nor
 * hidden, it enters crop mode; on a text that is not locked, it sends the
 * focus to the text's box in the Properties panel. In crop mode it does nothing.
 */
function doubleClickItem(state: GestureState, itemId: string, first: ItemPress | null, ctx: GestureContext): StepResult {
  if (state.crop) {
    return unchanged(state);
  }
  const { nodes } = ctx.document;
  const latest = first;
  const currentSelectedNodeId = ctx.selectedNodeIds.length === 1 ? ctx.selectedNodeIds[0] : null;
  const currentSelectionDrillTarget = currentSelectedNodeId ? getNextDrilldownNodeId(nodes, currentSelectedNodeId, itemId) : null;
  const directItemHitNodeId = latest && latest.itemId === itemId && latest.nodeId === itemId ? itemId : null;
  const effectiveSelectedNodeId =
    currentSelectedNodeId && (currentSelectedNodeId === itemId || currentSelectionDrillTarget)
      ? currentSelectedNodeId
      : directItemHitNodeId;
  if (!effectiveSelectedNodeId) {
    return unchanged(state);
  }
  const nextNodeId = getNextDrilldownNodeId(nodes, effectiveSelectedNodeId, itemId);
  if (nextNodeId && nextNodeId !== effectiveSelectedNodeId) {
    return result({ ...state, drilldownSource: 'item-hit' }, [{ kind: 'select', nodeId: nextNodeId }]);
  }
  const item = ctx.scene.orderedItems.find((entry) => entry.id === itemId);
  if (effectiveSelectedNodeId === itemId && item?.kind === 'image' && !isItemLocked(item, ctx) && !item.hidden) {
    return enterCrop({ ...state, drilldownSource: null }, itemId, ctx);
  }
  // A text is edited in the Properties panel: the double-click selects it and
  // sends the focus to its Text content box.
  if (effectiveSelectedNodeId === itemId && item?.kind === 'text' && !isItemLocked(item, ctx)) {
    return result(state, [
      { kind: 'select', nodeId: itemId },
      { kind: 'edit-text', itemId, selectAll: false, afterPress: true },
    ]);
  }
  return unchanged(state);
}
