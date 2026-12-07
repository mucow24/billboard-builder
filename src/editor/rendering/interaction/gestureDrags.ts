import type { CanvasItem, ProjectDocument } from '../../document/documentTypes';
import {
  collectLeafItems,
  getNodeById,
  hasLockedAncestor,
  isGroupNode,
  nodeHoldsLock,
} from '../../document/sceneGraph';
import { buildSnapCandidates } from '../../geometry/snapping';
import type { Point } from '../../geometry/transform2d';
import { isSession, type GestureContext, type GestureScene, type GestureState } from './gestureTypes';
import { buildRenderedRenderables, type SelectionFrame } from './interactionSession';
import { createDragSession, createGroupDragSession } from './createSession';
import { currentSelectionSetSignature, selectionFrameFor, type OwnedSelectionFrame } from './selectionFrame';
import type { RenderableCanvasItem } from './renderAdapter';
import { getSelectionRenderBounds } from './selectionGeometry';
import { getItemAABB } from '../../geometry/itemBounds';

/*
 * The drags a press starts, built from the editor as it is now: the scene,
 * the items as drawn and the selection's frame. The press decisions
 * (gesturePress.ts) build them at the press, and a pending click builds its
 * drag with them at the slop exit.
 */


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
export function renderedItemsOf(state: GestureState, scene: GestureScene): RenderableCanvasItem[] {
  const rendered = buildRenderedRenderables(scene.renderables, isSession(state.gesture) ? state.gesture : null);
  const crop = state.crop?.previewItem ?? null;
  return crop ? rendered.map((item) => (item.id === crop.id ? { ...item, ...crop } : item)) : rendered;
}

export function dragInputsOf(state: GestureState, ctx: GestureContext): DragInputs {
  const renderedItems = renderedItemsOf(state, ctx.scene);
  return {
    document: ctx.document,
    selectedNodeIds: ctx.selectedNodeIds,
    scene: ctx.scene,
    renderedItems,
    activeSelectionFrame: selectionFramesOf(ctx.scene, state.frame, renderedItems).activeSelectionFrame,
    selectionFixed: selectionFixedOf(ctx.document, ctx.scene),
  };
}

/**
 * The lines a gesture snaps to: the stage's, and those of the items it does
 * not move. Built once, at the press, and carried in the session.
 */
export const snapAmong = (scene: GestureScene, siblings: CanvasItem[]) =>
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

/**
 * The drag of a pending click past its slop, from the editor as it is now: its
 * item looked up by id, or null when that item is gone or may not move.
 */
export function buildPendingDrag(inputs: DragInputs, dragOf: { itemId: string; nodeId: string }, pointer: Point) {
  const item = inputs.scene.orderedItems.find((entry) => entry.id === dragOf.itemId);
  return item ? buildSelectedDrag(inputs, item, dragOf.nodeId, pointer) : null;
}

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

