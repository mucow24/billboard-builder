import {
  cloneCanvasNode,
  getNodeById,
  getNodeEntry,
  isGroupNode,
  resolveActionNodeIds,
  type NodeEntry,
} from '../document/sceneGraph';
import type {
  CanvasItem,
  CanvasNode,
  ReorderMode,
  SelectionItemChange,
} from '../document/documentTypes';
import { removePolygonVertex } from '../document/polygonVertices';
import { translateItem } from '../document/translateItem';
import {
  createTransactionAction as transaction,
  toEditorAction as command,
  type EditorAction,
  type SessionAction,
} from './editorActions';
import type { EditorState } from './editorState';
import {
  selectPrimarySelectedNodeId,
  selectSelectedGroup,
  selectSelectedItem,
  selectSelectedItems,
  selectSelectedNodes,
} from './selectors';
import { buildSelectionLockCommands, isNodePinned } from './selectionLock';
import { selectAllNodes, toggleSelectionNode } from './selectionOps';
import { buildTextStyleToggleCommands, type TextStyleToggle } from './textStyleToggle';

/**
 * The editor commands that act on the selection, as pure builders: each reads
 * the editor state and returns the one action that does the command (several
 * changes go in one transaction, so they are one undo step), or null when the
 * command has nothing to do. The store applies what they return.
 */

type ItemChanges = Array<{ itemId: string; changes: Partial<CanvasItem> }>;

/** The selected nodes a command works on: see `resolveActionNodeIds`. */
function resolveSelectedNodeIds(state: EditorState): string[] {
  return resolveActionNodeIds(state.document.nodes, state.session.selectedNodeIds);
}

/** The selected polygon that holds the vertex sub-selection, unless it is pinned. */
function selectedVertexPolygon(state: EditorState) {
  const selection = state.session.selectedPolygonVertex;
  if (!selection) {
    return null;
  }
  const node = getNodeById(state.document.nodes, selection.itemId);
  if (!node || isGroupNode(node) || node.kind !== 'polygon' || isNodePinned(state.document.nodes, node)) {
    return null;
  }
  return { node, vertexIndex: selection.vertexIndex };
}

/** Changes to several items, in one transaction. */
export function buildUpdateItems(changesById: ItemChanges): EditorAction | null {
  if (changesById.length === 0) {
    return null;
  }
  return transaction(
    changesById.map(({ itemId, changes }) => command({ type: 'update_node', itemId, changes }))
  );
}

/** Changes to the first selected node, when it is an item. */
function buildUpdateSelectedItem(state: EditorState, changes: Partial<CanvasItem>): EditorAction | null {
  const selectedId = selectPrimarySelectedNodeId(state);
  if (!selectedId) {
    return null;
  }
  const selectedNode = getNodeById(state.document.nodes, selectedId);
  if (!selectedNode || selectedNode.kind === 'group') {
    return null;
  }
  return command({ type: 'update_node', itemId: selectedId, changes });
}

/**
 * An inspector change to the selection: to every item in it, a selected
 * group's included, when it holds several, else to the one item.
 */
export function buildUpdateSelection(state: EditorState, changes: SelectionItemChange): EditorAction | null {
  const selectedItems = selectSelectedItems(state.document, state);
  const selectedItem = selectSelectedItem(state.document, state);
  const resolveChanges = (item: CanvasItem) =>
    typeof changes === 'function' ? changes(item) : changes;

  if (selectedItems.length > 1) {
    return buildUpdateItems(
      selectedItems.map((item) => ({
        itemId: item.id,
        changes: resolveChanges(item),
      }))
    );
  }

  const targetItem = selectedItems[0] ?? selectedItem ?? null;
  if (!targetItem) {
    return null;
  }

  return buildUpdateSelectedItem(state, resolveChanges(targetItem));
}

/** The opacity of the selected group. */
export function buildSetSelectedGroupOpacity(state: EditorState, opacity: number): EditorAction | null {
  const selectedGroup = selectSelectedGroup(state.document, state);
  if (!selectedGroup) {
    return null;
  }
  return command({ type: 'update_group', groupId: selectedGroup.id, changes: { opacity } });
}

/**
 * Locks or unlocks the selection (`buildSelectionLockCommands`), in one
 * transaction, so a multi-node lock is a single undo step. The selection is
 * kept either way, so a stray click is undone by clicking again; the canvas
 * shows a locked selection without transform handles.
 */
export function buildSetSelectionLocked(state: EditorState, locked: boolean): EditorAction | null {
  const commands = buildSelectionLockCommands(
    selectSelectedNodes(state.document, state),
    locked,
    state.document.nodes
  );
  return commands.length === 0 ? null : transaction(commands.map(command));
}

/** Toggles bold, italic and the rest on the selected text items, in one transaction. */
export function buildToggleSelectionTextStyle(state: EditorState, style: TextStyleToggle): EditorAction | null {
  const commands = buildTextStyleToggleCommands(selectSelectedItems(state.document, state), style);
  return commands.length === 0 ? null : transaction(commands.map(command));
}

/** Selects the group around the first selected node; null at the top level. */
export function buildSelectParent(state: EditorState): EditorAction | null {
  const selectedId = selectPrimarySelectedNodeId(state);
  if (!selectedId) {
    return null;
  }
  const entry = getNodeEntry(state.document.nodes, selectedId);
  if (!entry?.parent) {
    return null;
  }
  return command({ type: 'select_nodes', nodeIds: [entry.parent.id] });
}

/** Adds the node to the selection or takes it out (Shift-click). */
export function buildToggleNodeSelection(state: EditorState, nodeId: string): EditorAction | null {
  if (!getNodeById(state.document.nodes, nodeId)) {
    return null;
  }
  return command({
    type: 'select_nodes',
    nodeIds: toggleSelectionNode(state.session.selectedNodeIds, nodeId),
  });
}

/** Ctrl+A: see `selectAllNodes`. */
export function buildSelectAll(state: EditorState): EditorAction {
  return command({ type: 'select_nodes', nodeIds: selectAllNodes(state.document.nodes) });
}

export function buildDeleteSelection(state: EditorState): EditorAction | null {
  const selectedIds = state.session.selectedNodeIds;
  if (selectedIds.length === 0) {
    return null;
  }
  return command({ type: 'delete_nodes', nodeIds: selectedIds });
}

export function buildReorderSelection(state: EditorState, mode: ReorderMode): EditorAction | null {
  const selectedIds = resolveSelectedNodeIds(state);
  if (selectedIds.length === 0) {
    return null;
  }
  if (selectedIds.length === 1) {
    return command({ type: 'reorder_node', nodeId: selectedIds[0], mode });
  }
  return command({ type: 'reorder_nodes', nodeIds: selectedIds, mode });
}

export function buildGroupSelection(state: EditorState): EditorAction | null {
  const selectedIds = resolveSelectedNodeIds(state);
  if (selectedIds.length < 2) {
    return null;
  }
  return command({ type: 'group_nodes', nodeIds: selectedIds });
}

export function buildUngroupSelection(state: EditorState): EditorAction | null {
  const selectedId = selectPrimarySelectedNodeId(state);
  const selectedNode = selectedId ? getNodeById(state.document.nodes, selectedId) : undefined;
  if (!selectedId || !selectedNode || selectedNode.kind !== 'group') {
    return null;
  }
  return command({ type: 'ungroup_node', groupId: selectedId });
}

/**
 * Duplicates the selection and selects the copies. `newGroupIds` are the
 * copied groups, which the layers panel shows collapsed.
 *
 * Each selected node is copied into its own parent: the copies of one
 * parent's nodes go in as a block just above the topmost of them. A selection
 * that spans several parents (a top-level item and a child of a group, say)
 * duplicates in each of them, in one transaction, so it is a single undo step.
 * Inserting into one parent leaves the indices of the others as they were, so
 * each index still names the slot it was read for.
 */
export function buildDuplicate(state: EditorState): { action: EditorAction | null; newGroupIds: string[] } {
  const nodes = state.document.nodes;
  const entriesByParent = new Map<string | null, NodeEntry[]>();
  for (const nodeId of resolveSelectedNodeIds(state)) {
    const entry = getNodeEntry(nodes, nodeId);
    if (entry) {
      const parentId = entry.parent?.id ?? null;
      entriesByParent.set(parentId, [...(entriesByParent.get(parentId) ?? []), entry]);
    }
  }
  if (entriesByParent.size === 0) {
    return { action: null, newGroupIds: [] };
  }
  const clones: CanvasNode[] = [];
  const insertActions = [...entriesByParent].map(([parentId, entries]) => {
    const sortedEntries = entries.slice().sort((left, right) => left.index - right.index);
    const parentClones = sortedEntries.map(({ node }) => cloneCanvasNode(node));
    clones.push(...parentClones);
    return command({
      type: 'insert_nodes',
      nodes: parentClones,
      parentId: parentId ?? undefined,
      index: sortedEntries.at(-1)!.index + 1,
    });
  });
  return {
    action: transaction([
      ...insertActions,
      command({ type: 'select_nodes', nodeIds: clones.map((node) => node.id) }),
    ]),
    newGroupIds: clones.filter(isGroupNode).map((node) => node.id),
  };
}

/**
 * Delete with a polygon vertex sub-selected: removes that vertex and clears
 * the sub-selection, keeping the item selected. `handled` is false when there
 * is no such vertex to act on (none is selected, or its polygon is pinned), and
 * Delete then deletes the selection. At the floor (3 vertices for a polygon,
 * matching massimo; 2 for a line) only the sub-selection is cleared.
 */
export function buildDeleteVertex(state: EditorState): { action: EditorAction | null; handled: boolean } {
  const target = selectedVertexPolygon(state);
  if (!target) {
    return { action: null, handled: false };
  }
  const { node, vertexIndex } = target;
  const clearVertex: SessionAction = { family: 'session', type: 'set_selected_polygon_vertex', selection: null };
  const vertices = removePolygonVertex(node.vertices, vertexIndex, node.closed);
  return {
    action: vertices === node.vertices
      ? clearVertex
      : transaction([clearVertex, command({ type: 'update_node', itemId: node.id, changes: { vertices } })]),
    handled: true,
  };
}

/**
 * The items an arrow-key nudge moves: every leaf under the node, except that a
 * locked node, group or item, pins itself and everything inside it. A
 * generator is skipped too: it fills the canvas from the origin, and the canvas
 * draws it there whatever its x and y say, so an offset would only shift it in
 * the SVG export.
 */
function collectNudgeableItems(node: CanvasNode): CanvasItem[] {
  if (node.locked || node.kind === 'generator') {
    return [];
  }
  return isGroupNode(node) ? node.children.flatMap(collectNudgeableItems) : [node];
}

/**
 * An arrow-key nudge. With a polygon vertex sub-selected, only that vertex
 * moves; otherwise every item in the selection does, in one transaction. A
 * pinned node (`isNodePinned`) stays where it is however it came to be selected.
 */
export function buildNudge(state: EditorState, deltaX: number, deltaY: number): EditorAction | null {
  const vertexTarget = selectedVertexPolygon(state);
  if (vertexTarget) {
    const { node, vertexIndex } = vertexTarget;
    const vertices = node.vertices.map((vertex, index) =>
      index === vertexIndex
        ? { x: vertex.x + deltaX, y: vertex.y + deltaY }
        : vertex
    );
    return command({ type: 'update_node', itemId: node.id, changes: { vertices } });
  }
  const nodes = state.document.nodes;
  const updates = resolveSelectedNodeIds(state)
    .map((nodeId) => getNodeById(nodes, nodeId))
    .filter((node): node is CanvasNode => Boolean(node))
    .filter((node) => !isNodePinned(nodes, node))
    .flatMap(collectNudgeableItems)
    .map((item) => {
      const moved = translateItem(item, deltaX, deltaY);
      return {
        itemId: item.id,
        // The normalizer re-derives the polygon box from its vertices, so a
        // nudge must move the vertices themselves.
        changes: moved.kind === 'polygon' ? { vertices: moved.vertices } : { x: moved.x, y: moved.y },
      };
    });
  return buildUpdateItems(updates);
}

/**
 * The layers panel's lock button: flips the node's own flag. The selection is
 * left alone: a locked node may stay selected, and the canvas draws it without
 * transform handles.
 */
export function buildToggleNodeLocked(state: EditorState, nodeId: string): EditorAction | null {
  const node = getNodeById(state.document.nodes, nodeId);
  if (!node) {
    return null;
  }
  return command(
    isGroupNode(node)
      ? { type: 'update_group', groupId: nodeId, changes: { locked: !node.locked } }
      : { type: 'update_node', itemId: nodeId, changes: { locked: !node.locked } }
  );
}

/** The layers panel's eye button: flips the node's own hidden flag. */
export function buildToggleNodeHidden(state: EditorState, nodeId: string): EditorAction | null {
  const node = getNodeById(state.document.nodes, nodeId);
  if (!node) {
    return null;
  }
  return command(
    isGroupNode(node)
      ? { type: 'update_group', groupId: nodeId, changes: { hidden: !node.hidden } }
      : { type: 'update_node', itemId: nodeId, changes: { hidden: !node.hidden } }
  );
}
