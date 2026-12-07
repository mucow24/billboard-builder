import { useEditorStore } from '../state/store';
import type { CanvasItem, CanvasNode } from '../document/documentTypes';
import { getNodeById, isGroupNode, resolveActionNodeIds } from '../document/sceneGraph';
import { translateItem } from '../document/translateItem';
import {
  alignUnits,
  boundsOfBoxes,
  distributeUnits,
  type AlignEdge,
  type ArrangeMove,
  type ArrangeUnit,
  type DistributeAxis,
} from '../geometry/arrange';
import { getItemAABB } from '../geometry/itemBounds';
import type { EditorAction } from '../core/editorActions';
import type { EditorState } from '../core/editorState';
import { isNodePinned } from '../core/selectionLock';

/** What an Arrange button does. `toCanvas` matters only with more than one unit: one aligns to the canvas anyway. */
export type ArrangeOperation =
  | { kind: 'align'; edge: AlignEdge; toCanvas: boolean }
  | { kind: 'distribute'; axis: DistributeAxis };

function leavesOf(node: CanvasNode): CanvasItem[] {
  return isGroupNode(node) ? node.children.flatMap(leavesOf) : [node];
}

/** What can move as one unit: a node, its leaves, and the box around them. */
interface MovableNode {
  unit: ArrangeUnit;
  leaves: CanvasItem[];
}

/**
 * The selected nodes Arrange moves, each one unit: an item, or a group with
 * everything in it. A node that cannot move as one, as a drag on the canvas
 * refuses to move it (locked, inside a locked group, holding a locked item or
 * a generator, or a generator itself, which stays on the canvas), neither
 * moves nor counts toward the bounds.
 */
export function arrangeUnitsOf(state: EditorState): MovableNode[] {
  const nodes = state.document.nodes;
  return resolveActionNodeIds(nodes, state.session.selectedNodeIds)
    .map((nodeId) => getNodeById(nodes, nodeId))
    .filter((node): node is CanvasNode => Boolean(node) && !isNodePinned(nodes, node!))
    .flatMap((node) => {
      const leaves = leavesOf(node);
      if (leaves.length === 0 || leaves.some((leaf) => leaf.locked || leaf.kind === 'generator')) return [];
      const box = boundsOfBoxes(leaves.map(getItemAABB));
      return box ? [{ unit: { id: node.id, box }, leaves }] : [];
    });
}

/**
 * An Arrange button: every unit it moves, each leaf by its unit's move, in
 * one transaction (one undo step). One unit aligns to the canvas; several to
 * the box around them, or to the canvas with `toCanvas`. Null when nothing
 * moves.
 */
export function buildArrange(state: EditorState, operation: ArrangeOperation): EditorAction | null {
  const movable = arrangeUnitsOf(state);
  const units = movable.map(({ unit }) => unit);
  let moves: ArrangeMove[];
  if (operation.kind === 'distribute') {
    moves = distributeUnits(units, operation.axis);
  } else {
    const { width, height } = state.document.canvas;
    const canvas = { x: 0, y: 0, width, height };
    const target = units.length === 1 || operation.toCanvas ? canvas : boundsOfBoxes(units.map((unit) => unit.box));
    moves = target ? alignUnits(units, target, operation.edge) : [];
  }
  const steps = moves.flatMap(({ id, dx, dy }) =>
    (movable.find(({ unit }) => unit.id === id)?.leaves ?? []).map((leaf) => {
      const moved = translateItem(leaf, dx, dy);
      // The normalizer derives a polygon's box from its vertices: move them.
      const changes: Partial<CanvasItem> = moved.kind === 'polygon' ? { vertices: moved.vertices } : { x: moved.x, y: moved.y };
      return { type: 'update_node' as const, itemId: leaf.id, changes };
    }),
  );
  return steps.length > 0 ? { type: 'transaction', actions: steps } : null;
}

/** Runs an Arrange button on the editor's selection. */
export function arrangeSelection(operation: ArrangeOperation): void {
  const { editor, dispatch } = useEditorStore.getState();
  const action = buildArrange(editor, operation);
  if (action) dispatch(action);
}
