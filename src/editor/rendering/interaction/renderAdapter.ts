import {
  type FadedGroup,
  type FlattenedLeafNode,
  flattenVisibleLeafNodes,
  getNodeEntry,
  isCanvasItemNode,
  isGroupNode,
} from '../../document/sceneGraph';
import type { CanvasItem, ProjectDocument } from '../../document/documentTypes';

/**
 * An item as the stage draws it. `opacity` is what the item's own container
 * draws it at; `visibleOpacity` is what the user sees, times the groups that
 * fade as one (`fadedGroups`), which the stage draws around it.
 */
export type RenderableCanvasItem = CanvasItem & {
  groupPath: string[];
  selectableNodeId: string;
  visibleOpacity: number;
  fadedGroups: FadedGroup[];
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
 * The last renderable made from each item. A renderable is the item plus
 * values that come from around it, so when the item is the same object and
 * those are equal, the renderable it got last time is still right, and
 * giving it back lets the memoised item views skip the item (no redraw, and no
 * new raster for a text). Weak, so an item no document holds any more takes
 * its renderable with it.
 */
const renderableByItem = new WeakMap<CanvasItem, RenderableCanvasItem>();

function sameGroupPath(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function sameFadedGroups(a: readonly FadedGroup[], b: readonly FadedGroup[]): boolean {
  return (
    a.length === b.length && a.every((group, index) => group.id === b[index].id && group.opacity === b[index].opacity)
  );
}

function renderableOf(entry: FlattenedLeafNode, selectableNodeId: string): RenderableCanvasItem {
  const { item, groupPath, effectiveOpacity, visibleOpacity, fadedGroups } = entry;
  const last = renderableByItem.get(item);
  if (
    last &&
    last.opacity === effectiveOpacity &&
    last.visibleOpacity === visibleOpacity &&
    last.selectableNodeId === selectableNodeId &&
    sameGroupPath(last.groupPath, groupPath) &&
    sameFadedGroups(last.fadedGroups, fadedGroups)
  ) {
    return last;
  }
  const renderable = { ...item, groupPath, opacity: effectiveOpacity, visibleOpacity, fadedGroups, selectableNodeId };
  renderableByItem.set(item, renderable);
  return renderable;
}

/**
 * The visible items, back to front, each with the opacities it is drawn and
 * seen at, the groups around it and the node a click on it selects. An item
 * that is the same object as last time, with those unchanged, comes back as the
 * same renderable (see `renderableByItem`).
 */
export function buildRenderableCanvasItems(
  document: ProjectDocument,
  selectedNodeIds: string[]
): RenderableCanvasItem[] {
  const editableGroupId = getEditableGroupId(document, selectedNodeIds);

  return flattenVisibleLeafNodes(document.nodes).map((entry) =>
    renderableOf(
      entry,
      editableGroupId && entry.groupPath.includes(editableGroupId)
        ? (entry.groupPath[entry.groupPath.indexOf(editableGroupId) + 1] ?? entry.item.id)
        : entry.selectableNodeId
    )
  );
}
