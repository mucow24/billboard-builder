import { create } from 'zustand';

import { createDefaultEditorState } from '../core/editorState';
import {
  selectCanRedo,
  selectCanUndo,
  selectPrimarySelectedNodeId,
  selectSelectedGroup,
  selectSelectedItem,
  selectSelectedItems,
  selectSelectedNodes,
} from '../core/selectors';
import { buildSelectionLockCommands } from '../core/selectionLock';
import { buildTextStyleToggleCommands, type TextStyleToggle } from '../core/textStyleToggle';
import {
  createItemForKind,
  reduceEditorState,
} from '../core/editorReducer';
import { createTransactionAction, toEditorAction, type EditorAction } from '../core/editorActions';
import {
  selectAllNodes as selectAllNodeIds,
  toggleSelectionNode,
} from '../core/selectionOps';
import {
  cloneCanvasNode,
  getNodeById,
  getNodeEntry,
  hasLockedAncestor,
  isGroupNode,
  type NodeEntry,
} from '../document/sceneGraph';
import type {
  CanvasItem,
  CanvasLeafKind,
  CanvasNode,
  CanvasSize,
  CanvasTool,
  EditorCommand,
  ProjectDocument,
  ReorderMode,
  UploadedFont,
  SelectionItemChange,
} from '../document/documentTypes';
import type {
  EditorState as CoreEditorState,
  PolygonVertexSelection,
} from '../core/editorState';
import { removePolygonVertex } from '../document/polygonVertices';

export { applyEditorCommand, ensureFontRegistered } from '../core/editorReducer';

export interface EditorStoreState {
  editor: CoreEditorState;
  /**
   * A canvas gesture (drag, resize, rotate, marquee) or a crop drag is under way.
   * It commits from the state it started with, so undo and redo wait for it.
   */
  canvasGestureActive: boolean;
  setCanvasGestureActive: (active: boolean) => void;
  dispatch: (command: EditorCommand) => void;
  applyTransaction: (actions: Parameters<typeof createTransactionAction>[0]) => void;
  setActiveTool: (tool: CanvasTool) => void;
  // 'line' is not a kind of its own: it creates an open polygon.
  createItemAt: (kind: Exclude<CanvasLeafKind, 'image' | 'generator'> | 'line', x: number, y: number) => void;
  updateSelectedItem: (changes: Partial<CanvasItem>) => void;
  updateSelectedItems: (changesById: Array<{ itemId: string; changes: Partial<CanvasItem> }>) => void;
  updateSelectionItems: (changes: SelectionItemChange) => void;
  updateSelectedGroup: (opacity: number) => void;
  setSelectionLocked: (locked: boolean) => void;
  /** Toggles bold or italic on the selected text items (Ctrl/Cmd+B, Ctrl/Cmd+I). */
  toggleSelectionTextStyle: (style: TextStyleToggle) => void;
  selectSingleNode: (nodeId?: string) => void;
  selectParentNode: () => boolean;
  toggleSelectedNode: (nodeId: string) => void;
  selectAllNodes: () => void;
  deleteNode: (nodeId: string) => void;
  deleteSelectedNodes: () => void;
  reorderSelectedNode: (mode: ReorderMode) => void;
  moveNode: (nodeId: string, targetParentId: string | null, targetIndex: number) => void;
  groupSelectedNodes: () => void;
  ungroupSelectedNode: () => void;
  duplicateSelectedNodes: () => string[];
  nudgeSelectedNodes: (deltaX: number, deltaY: number) => void;
  setSelectedPolygonVertex: (selection: PolygonVertexSelection | null) => void;
  deleteSelectedPolygonVertex: () => boolean;
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  beginInteraction: () => void;
  commitInteraction: () => void;
  cancelInteraction: () => void;
  registerAvailableFont: (font: UploadedFont) => void;
  setMissingFontFamilies: (families: string[]) => void;
  loadDocument: (document: ProjectDocument) => void;
  addImageItem: (item: CanvasItem) => void;
  setCanvasSize: (canvas: CanvasSize) => void;
  setExportScale: (scale: number) => void;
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
 * The selected nodes a store action works on: each one that is in the
 * document, at any depth, once. A child drilled into inside a group is kept,
 * and a node is dropped when a group around it is selected too, so that the
 * group's action covers it once.
 */
function resolveSelectedNodeIds(state: CoreEditorState): string[] {
  const nodes = state.document.nodes;
  const selected = new Set(state.session.selectedNodeIds);
  return [...selected].filter((nodeId) => {
    const entry = getNodeEntry(nodes, nodeId);
    return entry ? !entry.ancestors.some((ancestor) => selected.has(ancestor.id)) : false;
  });
}

function applyStoreAction(state: EditorStoreState, action: EditorAction) {
  return {
    editor: reduceEditorState(state.editor, action),
  };
}

export const useEditorStore = create<EditorStoreState>((set, get) => {
  const initialState = createDefaultEditorState();

  return {
    editor: initialState,
    canvasGestureActive: false,
    setCanvasGestureActive: (active) => {
      if (get().canvasGestureActive !== active) {
        set({ canvasGestureActive: active });
      }
    },
    dispatch: (command) => set((state) => applyStoreAction(state, toEditorAction(command))),
    applyTransaction: (actions) => set((state) => applyStoreAction(state, createTransactionAction(actions))),
    setActiveTool: (tool) => set((state) => applyStoreAction(state, { family: 'session', type: 'set_active_tool', tool })),
    createItemAt: (kind, x, y) => {
      const item = createItemForKind(kind, x, y);
      get().dispatch({ type: 'add_node', item });
      get().setActiveTool('select');
    },
    updateSelectedItem: (changes) => {
      const selectedId = selectPrimarySelectedNodeId(get().editor);
      if (!selectedId) {
        return;
      }
      const selectedNode = getNodeById(get().editor.document.nodes, selectedId);
      if (!selectedNode || selectedNode.kind === 'group') {
        return;
      }
      get().dispatch({ type: 'update_node', itemId: selectedId, changes });
    },
    updateSelectedItems: (changesById) => {
      if (changesById.length === 0) {
        return;
      }
      get().applyTransaction(
        changesById.map(({ itemId, changes }) => ({
          family: 'document' as const,
          command: { type: 'update_node' as const, itemId, changes },
        }))
      );
    },
    updateSelectionItems: (changes) => {
      const editor = get().editor;
      const selectedItems = selectSelectedItems(editor.document, editor);
      const selectedItem = selectSelectedItem(editor.document, editor);
      const resolveChanges = (item: CanvasItem) =>
        typeof changes === 'function' ? changes(item) : changes;

      if (selectedItems.length > 1) {
        get().updateSelectedItems(
          selectedItems.map((item) => ({
            itemId: item.id,
            changes: resolveChanges(item),
          }))
        );
        return;
      }

      const targetItem = selectedItems[0] ?? selectedItem ?? null;
      if (!targetItem) {
        return;
      }

      get().updateSelectedItem(resolveChanges(targetItem));
    },
    updateSelectedGroup: (opacity) => {
      const selectedGroup = selectSelectedGroup(get().editor.document, get().editor);
      if (!selectedGroup) {
        return;
      }
      get().dispatch({ type: 'update_group', groupId: selectedGroup.id, changes: { opacity } });
    },
    setSelectionLocked: (locked) => {
      const editor = get().editor;
      const commands = buildSelectionLockCommands(
        selectSelectedNodes(editor.document, editor),
        locked,
        editor.document.nodes
      );
      if (commands.length === 0) {
        return;
      }
      // One transaction, so a multi-node lock is a single undo step. The
      // selection is kept either way, so a stray click is undone by clicking
      // again; the canvas shows a locked selection without transform handles.
      get().applyTransaction(
        commands.map((command) => ({ family: 'document' as const, command }))
      );
    },
    toggleSelectionTextStyle: (style) => {
      const editor = get().editor;
      const commands = buildTextStyleToggleCommands(
        selectSelectedItems(editor.document, editor),
        style
      );
      if (commands.length === 0) {
        return;
      }
      // One transaction, so toggling several text items is a single undo step.
      get().applyTransaction(
        commands.map((command) => ({ family: 'document' as const, command }))
      );
    },
    selectSingleNode: (nodeId) =>
      get().dispatch(nodeId ? { type: 'select_nodes', nodeIds: [nodeId] } : { type: 'clear_selection' }),
    selectParentNode: () => {
      const selectedId = selectPrimarySelectedNodeId(get().editor);
      if (!selectedId) {
        return false;
      }
      const entry = getNodeEntry(get().editor.document.nodes, selectedId);
      if (!entry?.parent) {
        return false;
      }
      get().dispatch({ type: 'select_nodes', nodeIds: [entry.parent.id] });
      return true;
    },
    toggleSelectedNode: (nodeId) => {
      const node = getNodeById(get().editor.document.nodes, nodeId);
      if (!node) {
        return;
      }
      get().dispatch({
        type: 'select_nodes',
        nodeIds: toggleSelectionNode(get().editor.session.selectedNodeIds, nodeId),
      });
    },
    selectAllNodes: () => {
      get().dispatch({
        type: 'select_nodes',
        nodeIds: selectAllNodeIds(get().editor.document.nodes),
      });
    },
    deleteNode: (nodeId) => {
      get().dispatch({ type: 'delete_nodes', nodeIds: [nodeId] });
    },
    deleteSelectedNodes: () => {
      const selectedIds = get().editor.session.selectedNodeIds;
      if (selectedIds.length === 0) {
        return;
      }
      get().dispatch({ type: 'delete_nodes', nodeIds: selectedIds });
    },
    reorderSelectedNode: (mode) => {
      const selectedIds = resolveSelectedNodeIds(get().editor);
      if (selectedIds.length === 0) {
        return;
      }
      if (selectedIds.length === 1) {
        get().dispatch({ type: 'reorder_node', nodeId: selectedIds[0], mode });
        return;
      }
      get().dispatch({ type: 'reorder_nodes', nodeIds: selectedIds, mode });
    },
    moveNode: (nodeId, targetParentId, targetIndex) => {
      get().dispatch({ type: 'move_node', nodeId, targetParentId, targetIndex });
    },
    groupSelectedNodes: () => {
      const selectedIds = resolveSelectedNodeIds(get().editor);
      if (selectedIds.length < 2) {
        return;
      }
      get().dispatch({ type: 'group_nodes', nodeIds: selectedIds });
    },
    ungroupSelectedNode: () => {
      const selectedId = selectPrimarySelectedNodeId(get().editor);
      const selectedNode = selectedId ? getNodeById(get().editor.document.nodes, selectedId) : undefined;
      if (!selectedId || !selectedNode || selectedNode.kind !== 'group') {
        return;
      }
      get().dispatch({ type: 'ungroup_node', groupId: selectedId });
    },
    duplicateSelectedNodes: () => {
      const nodes = get().editor.document.nodes;
      // Each selected node is copied into its own parent: the copies of one
      // parent's nodes go in as a block just above the topmost of them. A
      // selection that spans several parents (a top-level item and a child
      // of a group, say) duplicates in each of them.
      const entriesByParent = new Map<string | null, NodeEntry[]>();
      for (const nodeId of resolveSelectedNodeIds(get().editor)) {
        const entry = getNodeEntry(nodes, nodeId);
        if (entry) {
          const parentId = entry.parent?.id ?? null;
          entriesByParent.set(parentId, [...(entriesByParent.get(parentId) ?? []), entry]);
        }
      }
      if (entriesByParent.size === 0) {
        return [];
      }
      const clones: CanvasNode[] = [];
      const insertActions = [...entriesByParent].map(([parentId, entries]) => {
        const sortedEntries = entries.slice().sort((left, right) => left.index - right.index);
        const parentClones = sortedEntries.map(({ node }) => cloneCanvasNode(node));
        clones.push(...parentClones);
        return {
          family: 'document' as const,
          command: {
            type: 'insert_nodes' as const,
            nodes: parentClones,
            parentId: parentId ?? undefined,
            index: sortedEntries.at(-1)!.index + 1,
          },
        };
      });
      // One transaction, so the duplicate is a single undo step however many
      // parents it spans. Inserting into one parent leaves the indices of the
      // others as they were, so each index still names the slot it was read for.
      get().applyTransaction([
        ...insertActions,
        {
          family: 'selection' as const,
          command: { type: 'select_nodes' as const, nodeIds: clones.map((node) => node.id) },
        },
      ]);
      return clones.filter(isGroupNode).map((node) => node.id);
    },
    setSelectedPolygonVertex: (selection) =>
      set((state) =>
        applyStoreAction(state, {
          family: 'session',
          type: 'set_selected_polygon_vertex',
          selection,
        })
      ),
    deleteSelectedPolygonVertex: () => {
      const selection = get().editor.session.selectedPolygonVertex;
      if (!selection) {
        return false;
      }
      const node = getNodeById(get().editor.document.nodes, selection.itemId);
      if (
        !node ||
        isGroupNode(node) ||
        node.kind !== 'polygon' ||
        node.locked ||
        hasLockedAncestor(get().editor.document.nodes, node.id)
      ) {
        return false;
      }
      // Clear the sub-selection either way; the removal itself no-ops at the
      // floor (3 vertices for a polygon, matching massimo; 2 for a line),
      // keeping the item selected.
      get().setSelectedPolygonVertex(null);
      const vertices = removePolygonVertex(node.vertices, selection.vertexIndex, node.closed);
      if (vertices !== node.vertices) {
        get().dispatch({ type: 'update_node', itemId: node.id, changes: { vertices } });
      }
      return true;
    },
    nudgeSelectedNodes: (deltaX, deltaY) => {
      const vertexSelection = get().editor.session.selectedPolygonVertex;
      if (vertexSelection) {
        const node = getNodeById(get().editor.document.nodes, vertexSelection.itemId);
        if (
          node &&
          !isGroupNode(node) &&
          node.kind === 'polygon' &&
          !node.locked &&
          !hasLockedAncestor(get().editor.document.nodes, node.id)
        ) {
          const vertices = node.vertices.map((vertex, index) =>
            index === vertexSelection.vertexIndex
              ? { x: vertex.x + deltaX, y: vertex.y + deltaY }
              : vertex
          );
          get().dispatch({ type: 'update_node', itemId: node.id, changes: { vertices } });
          return;
        }
      }
      const selectedIds = resolveSelectedNodeIds(get().editor);
      // A node inside a locked group is pinned by that group, as the canvas
      // pins it, so it stays where it is however it came to be selected.
      const selectedNodes = selectedIds
        .map((nodeId) => getNodeById(get().editor.document.nodes, nodeId))
        .filter((node): node is CanvasNode => Boolean(node))
        .filter((node) => !hasLockedAncestor(get().editor.document.nodes, node.id));
      const updates = selectedNodes
        .flatMap(collectNudgeableItems)
        .map((item) => ({
          itemId: item.id,
          changes: item.kind === 'polygon'
            ? {
                // The normalizer re-derives the polygon box from its vertices,
                // so a nudge must move the vertices themselves.
                vertices: item.vertices.map((vertex) => ({
                  x: vertex.x + deltaX,
                  y: vertex.y + deltaY,
                })),
              }
            : {
                x: item.x + deltaX,
                y: item.y + deltaY,
              },
        }));
      get().updateSelectedItems(updates);
    },
    undo: () => set((state) => applyStoreAction(state, { family: 'history', type: 'undo' })),
    redo: () => set((state) => applyStoreAction(state, { family: 'history', type: 'redo' })),
    canUndo: () => selectCanUndo(get().editor.history),
    canRedo: () => selectCanRedo(get().editor.history),
    beginInteraction: () => set((state) => applyStoreAction(state, { family: 'interaction', type: 'begin' })),
    commitInteraction: () => set((state) => applyStoreAction(state, { family: 'interaction', type: 'commit' })),
    cancelInteraction: () => set((state) => applyStoreAction(state, { family: 'interaction', type: 'cancel' })),
    registerAvailableFont: (font) => set((state) => applyStoreAction(state, { family: 'session', type: 'register_available_font', font })),
    setMissingFontFamilies: (families) => set((state) => applyStoreAction(state, { family: 'session', type: 'set_missing_font_families', families })),
    loadDocument: (document) => get().dispatch({ type: 'load_document', document }),
    addImageItem: (item) => get().dispatch({ type: 'add_node', item }),
    setCanvasSize: (canvas) => get().dispatch({ type: 'set_canvas_size', canvas }),
    setExportScale: (scale) => set((state) => applyStoreAction(state, { family: 'session', type: 'set_export_scale', scale })),
  };
});
