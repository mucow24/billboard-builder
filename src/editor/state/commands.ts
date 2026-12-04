import type { EditorAction } from '../core/editorActions';
import type { EditorState } from '../core/editorState';
import { createGeneratorItem } from '../document/documentDefaults';
import type { ReorderMode } from '../document/documentTypes';
import {
  buildSelectGroupChildren,
  buildToggleNodeHidden,
  buildToggleNodeLocked,
} from '../core/selectionCommands';
import { useEditorStore } from './store';

/**
 * Editor commands that components call directly: each runs its builder from
 * `core/selectionCommands` on the store's current state and applies the action
 * it returns.
 */

function run<Args extends unknown[]>(
  build: (editor: EditorState, ...args: Args) => EditorAction | null,
  ...args: Args
): void {
  const action = build(useEditorStore.getState().editor, ...args);
  if (action) {
    useEditorStore.getState().dispatch(action);
  }
}

export const toggleNodeLocked = (nodeId: string) => run(buildToggleNodeLocked, nodeId);
export const toggleNodeHidden = (nodeId: string) => run(buildToggleNodeHidden, nodeId);
export const selectGroupChildren = () => run(buildSelectGroupChildren);

/** Renames a group (a Layers row's name field). */
export function renameGroup(groupId: string, name: string): void {
  useEditorStore.getState().dispatch({ type: 'update_group', groupId, changes: { name } });
}

/** Moves one node a step or to an end of the stacking order (Alt+Arrow on its Layers grip). */
export function reorderNode(nodeId: string, mode: ReorderMode): void {
  useEditorStore.getState().dispatch({ type: 'reorder_nodes', nodeIds: [nodeId], mode });
}

/** The canvas name field in the top bar. */
export function setCanvasName(name: string): void {
  useEditorStore.getState().dispatch({ type: 'set_canvas_name', name });
}

/** Canvas > Background. */
export function setBackground(background: string): void {
  useEditorStore.getState().dispatch({ type: 'set_background', background });
}

/** The tool palette's generators: adds one of `type`, sized to the canvas. */
export function addGenerator(type: string): void {
  const { canvas } = useEditorStore.getState().editor.document;
  useEditorStore.getState().dispatch({
    type: 'insert_nodes',
    nodes: [createGeneratorItem(type, canvas.width, canvas.height)],
  });
}
