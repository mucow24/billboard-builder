import {
  collectLeafItems,
  getNodeById,
  isCanvasItemNode,
  isGroupNode,
} from '../document/sceneGraph';
import type { CanvasItem, CanvasNode, GroupNode, ProjectDocument } from '../document/documentTypes';
import type { HistoryState, SessionState } from './editorState';

/** What the selection selectors read of the editor state: an `EditorState` will do. */
export interface SelectionSource {
  session: Pick<SessionState, 'selectedNodeIds'>;
}

export function selectPrimarySelectedNodeId(state: SelectionSource): string | undefined {
  return state.session.selectedNodeIds[0];
}

export function selectSelectedNodes(
  document: ProjectDocument,
  state: SelectionSource
): CanvasNode[] {
  return state.session.selectedNodeIds
    .map((nodeId) => getNodeById(document.nodes, nodeId))
    .filter((node): node is CanvasNode => Boolean(node));
}

export function selectSelectedNode(
  document: ProjectDocument,
  state: SelectionSource
): CanvasNode | undefined {
  const selectedId = selectPrimarySelectedNodeId(state);
  return selectedId ? getNodeById(document.nodes, selectedId) : undefined;
}

export function selectSelectedGroup(
  document: ProjectDocument,
  state: SelectionSource
): GroupNode | undefined {
  const selectedNode = selectSelectedNode(document, state);
  return selectedNode && isGroupNode(selectedNode) ? selectedNode : undefined;
}

export function selectSelectedItem(
  document: ProjectDocument,
  state: SelectionSource
): CanvasItem | undefined {
  const selectedNode = selectSelectedNode(document, state);
  return selectedNode && isCanvasItemNode(selectedNode) ? selectedNode : undefined;
}

export function selectSelectedItems(
  document: ProjectDocument,
  state: SelectionSource
): CanvasItem[] {
  return selectSelectedNodes(document, state).flatMap((node) =>
    isCanvasItemNode(node) ? [node] : collectLeafItems(node)
  );
}

export function selectCanUndo(history: HistoryState): boolean {
  return history.past.length > 0;
}

export function selectCanRedo(history: HistoryState): boolean {
  return history.future.length > 0;
}
