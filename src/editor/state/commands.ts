import { reduceEditorState } from '../core/editorReducer';
import type { EditorAction } from '../core/editorActions';
import type { EditorState } from '../core/editorState';
import { buildToggleNodeHidden, buildToggleNodeLocked } from '../core/selectionCommands';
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
    useEditorStore.setState((state) => ({ editor: reduceEditorState(state.editor, action) }));
  }
}

export const toggleNodeLocked = (nodeId: string) => run(buildToggleNodeLocked, nodeId);
export const toggleNodeHidden = (nodeId: string) => run(buildToggleNodeHidden, nodeId);
