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

/**
 * The last renderable made from each item. A renderable is the item plus three
 * values that come from around it, so when the item is the same object and
 * those three are equal, the renderable it got last time is still right, and
 * giving it back lets the memoised item views skip the item (no redraw, and no
 * new raster for a text). Weak, so an item no document holds any more takes
 * its renderable with it.
 */
const renderableByItem = new WeakMap<CanvasItem, RenderableCanvasItem>();

function sameGroupPath(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function renderableOf(
  item: CanvasItem,
  groupPath: string[],
  opacity: number,
  selectableNodeId: string
): RenderableCanvasItem {
  const last = renderableByItem.get(item);
  if (
    last &&
    last.opacity === opacity &&
    last.selectableNodeId === selectableNodeId &&
    sameGroupPath(last.groupPath, groupPath)
  ) {
    return last;
  }
  const renderable = { ...item, groupPath, opacity, selectableNodeId };
  renderableByItem.set(item, renderable);
  return renderable;
}

/**
 * The visible items, back to front, each with its effective opacity, the
 * groups around it and the node a click on it selects. An item that is the
 * same object as last time, with those three unchanged, comes back as the
 * same renderable (see `renderableByItem`).
 */
export function buildRenderableCanvasItems(
  document: ProjectDocument,
  selectedNodeIds: string[] = []
): RenderableCanvasItem[] {
  const editableGroupId = getEditableGroupId(document, selectedNodeIds);

  return flattenVisibleLeafNodes(document.nodes).map((entry) =>
    renderableOf(
      entry.item,
      entry.groupPath,
      entry.effectiveOpacity,
      editableGroupId && entry.groupPath.includes(editableGroupId)
        ? (entry.groupPath[entry.groupPath.indexOf(editableGroupId) + 1] ?? entry.item.id)
        : entry.selectableNodeId
    )
  );
}
