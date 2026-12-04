import { create } from 'zustand';

import { createDefaultEditorState } from '../core/editorState';
import type { TextStyleToggle } from '../core/textStyleToggle';
import { reduceEditorState } from '../core/editorReducer';
import { createTransactionAction, toEditorAction, type EditorAction } from '../core/editorActions';
import {
  buildDeleteSelection,
  buildDeleteVertex,
  buildDuplicate,
  buildGroupSelection,
  buildNudge,
  buildReorderSelection,
  buildSelectAll,
  buildSelectParent,
  buildSetSelectedGroupOpacity,
  buildSetSelectionLocked,
  buildToggleNodeSelection,
  buildToggleSelectionTextStyle,
  buildUngroupSelection,
  buildUpdateItems,
  buildUpdateSelection,
} from '../core/selectionCommands';
import type {
  CanvasItem,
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
  beginInteraction: () => void;
  commitInteraction: () => void;
  registerAvailableFont: (font: UploadedFont) => void;
  setMissingFontFamilies: (families: string[]) => void;
  loadDocument: (document: ProjectDocument) => void;
  addImageItem: (item: CanvasItem) => void;
  setCanvasSize: (canvas: CanvasSize) => void;
}

function applyStoreAction(state: EditorStoreState, action: EditorAction) {
  return {
    editor: reduceEditorState(state.editor, action),
  };
}

export const useEditorStore = create<EditorStoreState>((set, get) => {
  const initialState = createDefaultEditorState();
  /** Applies what a builder in `core/selectionCommands` returns; null does nothing. */
  const apply = (action: EditorAction | null) => {
    if (action) {
      set((state) => applyStoreAction(state, action));
    }
  };
  /** Runs a builder on the current state and applies its action, which it returns. */
  const run = <Args extends unknown[]>(
    build: (editor: CoreEditorState, ...args: Args) => EditorAction | null,
    ...args: Args
  ) => {
    const action = build(get().editor, ...args);
    apply(action);
    return action;
  };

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
    updateSelectedItems: (changesById) => apply(buildUpdateItems(changesById)),
    updateSelectionItems: (changes) => run(buildUpdateSelection, changes),
    updateSelectedGroup: (opacity) => run(buildSetSelectedGroupOpacity, opacity),
    setSelectionLocked: (locked) => run(buildSetSelectionLocked, locked),
    toggleSelectionTextStyle: (style) => run(buildToggleSelectionTextStyle, style),
    selectSingleNode: (nodeId) =>
      get().dispatch(nodeId ? { type: 'select_nodes', nodeIds: [nodeId] } : { type: 'clear_selection' }),
    selectParentNode: () => run(buildSelectParent) !== null,
    toggleSelectedNode: (nodeId) => run(buildToggleNodeSelection, nodeId),
    selectAllNodes: () => run(buildSelectAll),
    deleteNode: (nodeId) => {
      get().dispatch({ type: 'delete_nodes', nodeIds: [nodeId] });
    },
    deleteSelectedNodes: () => run(buildDeleteSelection),
    reorderSelectedNode: (mode) => run(buildReorderSelection, mode),
    moveNode: (nodeId, targetParentId, targetIndex) => {
      get().dispatch({ type: 'move_node', nodeId, targetParentId, targetIndex });
    },
    groupSelectedNodes: () => run(buildGroupSelection),
    ungroupSelectedNode: () => run(buildUngroupSelection),
    duplicateSelectedNodes: () => {
      const { action, newGroupIds } = buildDuplicate(get().editor);
      apply(action);
      return newGroupIds;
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
      const { action, handled } = buildDeleteVertex(get().editor);
      apply(action);
      return handled;
    },
    nudgeSelectedNodes: (deltaX, deltaY) => run(buildNudge, deltaX, deltaY),
    undo: () => set((state) => applyStoreAction(state, { family: 'history', type: 'undo' })),
    redo: () => set((state) => applyStoreAction(state, { family: 'history', type: 'redo' })),
    beginInteraction: () => set((state) => applyStoreAction(state, { family: 'interaction', type: 'begin' })),
    commitInteraction: () => set((state) => applyStoreAction(state, { family: 'interaction', type: 'commit' })),
    registerAvailableFont: (font) => set((state) => applyStoreAction(state, { family: 'session', type: 'register_available_font', font })),
    setMissingFontFamilies: (families) => set((state) => applyStoreAction(state, { family: 'session', type: 'set_missing_font_families', families })),
    loadDocument: (document) => get().dispatch({ type: 'load_document', document }),
    addImageItem: (item) => get().dispatch({ type: 'add_node', item }),
    setCanvasSize: (canvas) => get().dispatch({ type: 'set_canvas_size', canvas }),
  };
});
