import {
  flattenVisibleLeafNodes,
  getNodeEntry,
  isCanvasItemNode,
  isGroupNode,
} from '../../document/sceneGraph';
import type { CanvasItem, ProjectDocument } from '../../document/documentTypes';

export type RenderableCanvasItem = CanvasItem & {
  groupPath: string[];
  selectableNodeId: string;
};

/**
 * The group whose children a click addresses directly: a selected group, or
 * the group the selection was drilled into. Several selected nodes are drilled
 * into their group when they all are its direct children, as after Shift-click
 * on a sibling of a drilled-into child.
 */
function getEditableGroupId(document: ProjectDocument, selectedNodeIds: string[]): string | null {
  if (selectedNodeIds.length === 0) {
    return null;
  }
  if (selectedNodeIds.length > 1) {
    const parentIds = new Set(
      selectedNodeIds.map((nodeId) => getNodeEntry(document.nodes, nodeId)?.parent?.id ?? null),
    );
    const [parentId] = parentIds;
    return parentIds.size === 1 ? parentId : null;
  }
  const selectedEntry = getNodeEntry(document.nodes, selectedNodeIds[0]);
  if (!selectedEntry) {
    return null;
  }
  if (isGroupNode(selectedEntry.node)) {
    return selectedEntry.node.id;
  }
  if (!isCanvasItemNode(selectedEntry.node) || !selectedEntry.parent) {
    return null;
  }
  return selectedEntry.parent.id;
}

export function buildRenderableCanvasItems(
  document: ProjectDocument,
  selectedNodeIds: string[] = []
): RenderableCanvasItem[] {
  const editableGroupId = getEditableGroupId(document, selectedNodeIds);

  return flattenVisibleLeafNodes(document.nodes).map((entry) => ({
    ...entry.item,
    groupPath: entry.groupPath,
    opacity: entry.effectiveOpacity,
    selectableNodeId:
      editableGroupId && entry.groupPath.includes(editableGroupId)
        ? (() => {
            const editableGroupIndex = entry.groupPath.indexOf(editableGroupId);
            const nextGroupId = entry.groupPath[editableGroupIndex + 1];
            return nextGroupId ?? entry.item.id;
          })()
        : entry.selectableNodeId,
  }));
}
