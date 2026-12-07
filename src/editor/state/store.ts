import { create } from 'zustand';

import { createDefaultEditorState } from '../core/editorState';
import type { TextStyleToggle } from '../core/textStyleToggle';
import { reduceEditorState } from '../core/editorReducer';
import type { EditorAction } from '../core/editorActions';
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
  ProjectDocument,
  ReorderMode,
  UploadedFont,
  SelectionItemChange,
} from '../document/documentTypes';
import type {
  EditorState as CoreEditorState,
  PolygonVertexSelection,
} from '../core/editorState';

export interface TextEditRequest {
  itemId: string;
  /** Select the whole text, else put the caret at its end. */
  selectAll: boolean;
  /**
   * Asked during a press (a double-click's second): the focus waits for the
   * press to end, since the browser's default for the mousedown that follows
   * the pointerdown moves the focus to the page.
   */
  afterPress: boolean;
}

export interface EditorStoreState {
  editor: CoreEditorState;
  /**
   * A canvas gesture (drag, resize, rotate, marquee) or a crop drag is under way.
   * It commits from the state it started with, so undo and redo wait for it.
   */
  canvasGestureActive: boolean;
  setCanvasGestureActive: (active: boolean) => void;
  /** The node of the Layers row under the pointer, which the canvas outlines. */
  layersHoveredNodeId: string | null;
  /**
   * The pointer went onto a Layers row or off it. Going off a row clears only
   * that row's node, never a row the pointer has gone onto since.
   */
  setLayersRowHovered: (nodeId: string, hovering: boolean) => void;
  /**
   * A text whose Text content box in the Properties panel is to take the
   * focus: one the Text tool has just made (its text selected, so typing
   * replaces it), or one double-clicked on the canvas (the caret at the end).
   * The canvas asks; the panel opens its Properties tab and the box takes the
   * focus and the request (`takeTextEditRequest`). A new object each time.
   */
  textEditRequest: TextEditRequest | null;
  requestTextEdit: (request: TextEditRequest) => void;
  /** The box has taken the focus: the request is done. */
  takeTextEditRequest: () => void;
  /** Applies one action, a transaction included, to the editor state. */
  dispatch: (action: EditorAction) => void;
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
  /** Puts the font registry's list in the session (`fontList`): only the list's subscription calls it. */
  setAvailableFonts: (fonts: UploadedFont[]) => void;
  setMissingFontFamilies: (families: string[]) => void;
  loadDocument: (document: ProjectDocument) => void;
  addImageItem: (item: CanvasItem) => void;
  setCanvasSize: (canvas: CanvasSize) => void;
}

export const useEditorStore = create<EditorStoreState>((set, get) => {
  const initialState = createDefaultEditorState();
  /** Applies what a builder in `core/selectionCommands` returns; null does nothing. */
  const apply = (action: EditorAction | null) => {
    if (action) {
      get().dispatch(action);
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
    layersHoveredNodeId: null,
    setLayersRowHovered: (nodeId, hovering) => {
      const current = get().layersHoveredNodeId;
      const next = hovering ? nodeId : current === nodeId ? null : current;
      if (next !== current) {
        set({ layersHoveredNodeId: next });
      }
    },
    textEditRequest: null,
    requestTextEdit: (request) => set({ textEditRequest: { ...request } }),
    takeTextEditRequest: () => {
      if (get().textEditRequest) set({ textEditRequest: null });
    },
    dispatch: (action) => set((state) => ({ editor: reduceEditorState(state.editor, action) })),
    setActiveTool: (tool) => get().dispatch({ type: 'set_active_tool', tool }),
    updateSelectedItems: (changesById) => apply(buildUpdateItems(changesById)),
    updateSelectionItems: (changes) => run(buildUpdateSelection, changes),
    updateSelectedGroup: (opacity) => run(buildSetSelectedGroupOpacity, opacity),
    setSelectionLocked: (locked) => run(buildSetSelectionLocked, locked),
    toggleSelectionTextStyle: (style) => run(buildToggleSelectionTextStyle, style),
    selectSingleNode: (nodeId) =>
      get().dispatch({ type: 'select_nodes', nodeIds: nodeId ? [nodeId] : [] }),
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
      get().dispatch({ type: 'set_selected_polygon_vertex', selection }),
    deleteSelectedPolygonVertex: () => {
      const { action, handled } = buildDeleteVertex(get().editor);
      apply(action);
      return handled;
    },
    nudgeSelectedNodes: (deltaX, deltaY) => run(buildNudge, deltaX, deltaY),
    undo: () => get().dispatch({ type: 'undo' }),
    redo: () => get().dispatch({ type: 'redo' }),
    beginInteraction: () => get().dispatch({ type: 'begin_interaction' }),
    commitInteraction: () => get().dispatch({ type: 'commit_interaction' }),
    setAvailableFonts: (fonts) => get().dispatch({ type: 'set_available_fonts', fonts }),
    setMissingFontFamilies: (families) => get().dispatch({ type: 'set_missing_font_families', families }),
    loadDocument: (document) => get().dispatch({ type: 'load_document', document }),
    addImageItem: (item) => get().dispatch({ type: 'insert_nodes', nodes: [item] }),
    setCanvasSize: (canvas) => get().dispatch({ type: 'set_canvas_size', canvas }),
  };
});
