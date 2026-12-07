import type {
  CanvasItem,
  CanvasNode,
  GroupNode,
  ReorderMode,
} from './documentTypes';
import { holdsValues, mapKeepingIdentity } from './keepIdentity';
import { translateItem } from './translateItem';

export const DUPLICATE_ITEM_OFFSET = 24;

/** A group that fades as one picture (`groupFadesAsOne`), with its opacity. */
export interface FadedGroup {
  id: string;
  opacity: number;
}

export interface FlattenedLeafNode {
  item: CanvasItem;
  /**
   * The opacity the item is drawn at by itself: its own times that of each
   * group around it that does not fade as one. A group that fades as one
   * applies its opacity once, to the picture of all its children.
   */
  effectiveOpacity: number;
  /** What the user sees: the item's opacity times that of every group around it. */
  visibleOpacity: number;
  /** The groups around the item that fade as one, outermost first. */
  fadedGroups: FadedGroup[];
  selectableNodeId: string;
  groupPath: string[];
}

export interface LayerRow {
  ancestorGroupIds: string[];
  immediateChildCount: number;
  depth: number;
  hasChildren: boolean;
  node: CanvasNode;
  selectableNodeId: string;
}

export interface NodeEntry {
  ancestors: GroupNode[];
  index: number;
  node: CanvasNode;
  parent: GroupNode | null;
}

export function isGroupNode(node: CanvasNode): node is GroupNode {
  return node.kind === 'group';
}

export function isCanvasItemNode(node: CanvasNode): node is CanvasItem {
  return node.kind !== 'group';
}

export const DEFAULT_GROUP_NAME = 'Group';

export function createGroupNode(children: CanvasNode[] = [], name = DEFAULT_GROUP_NAME): GroupNode {
  return {
    id: crypto.randomUUID(),
    kind: 'group',
    name,
    locked: false,
    hidden: false,
    opacity: 1,
    children,
  };
}

export function visitNodes(
  nodes: CanvasNode[],
  visitor: (node: CanvasNode, parent: GroupNode | null, depth: number) => void,
  parent: GroupNode | null = null,
  depth = 0
) {
  for (const node of nodes) {
    visitor(node, parent, depth);
    if (isGroupNode(node)) {
      visitNodes(node.children, visitor, node, depth + 1);
    }
  }
}

export function getNodeEntry(nodes: CanvasNode[], nodeId: string): NodeEntry | null {
  function visit(
    currentNodes: CanvasNode[],
    parent: GroupNode | null,
    ancestors: GroupNode[]
  ): NodeEntry | null {
    for (const [index, node] of currentNodes.entries()) {
      if (node.id === nodeId) {
        return { node, parent, ancestors, index };
      }
      if (isGroupNode(node)) {
        const result = visit(node.children, node, [...ancestors, node]);
        if (result) {
          return result;
        }
      }
    }
    return null;
  }

  return visit(nodes, null, []);
}

export function getNodeById(nodes: CanvasNode[], nodeId: string): CanvasNode | undefined {
  return getNodeEntry(nodes, nodeId)?.node;
}

/**
 * The selected nodes an action on the selection works on (group, reorder,
 * duplicate, delete, nudge): each one that is in the document, at any depth,
 * once. A child drilled into inside a group is kept, and a node is dropped
 * when a group around it is selected too, so that the group's action covers
 * it once. The toolbar decides which buttons are enabled from the same list,
 * so a button and its shortcut always agree.
 */
export function resolveActionNodeIds(nodes: CanvasNode[], selectedNodeIds: string[]): string[] {
  const selected = new Set(selectedNodeIds);
  return [...selected].filter((nodeId) => {
    const entry = getNodeEntry(nodes, nodeId);
    return entry ? !entry.ancestors.some((ancestor) => selected.has(ancestor.id)) : false;
  });
}

export function getNodeIds(nodes: CanvasNode[]): string[] {
  const ids: string[] = [];
  visitNodes(nodes, (node) => {
    ids.push(node.id);
  });
  return ids;
}

/**
 * Whether a group's opacity fades it as one picture: its children drawn as at
 * 1, then that picture made see-through, as SVG's `<g opacity>` does. Faded
 * one by one, children that overlap show through each other; a group of one
 * visible leaf looks the same either way and keeps the cheaper path. At 1 and
 * at 0 there is nothing to fade.
 */
export function groupFadesAsOne(group: GroupNode): boolean {
  if (group.opacity <= 0 || group.opacity >= 1) return false;
  let visibleLeaves = 0;
  const count = (nodes: CanvasNode[]): boolean =>
    nodes.some((node) => {
      if (node.hidden) return false;
      if (isGroupNode(node)) return count(node.children);
      visibleLeaves += 1;
      return visibleLeaves >= 2;
    });
  return count(group.children);
}

/** The visible leaves, back to front, each with the opacities it is drawn at. */
export function flattenVisibleLeafNodes(nodes: CanvasNode[]): FlattenedLeafNode[] {
  const flattened: FlattenedLeafNode[] = [];
  const visit = (
    current: CanvasNode[],
    drawnOpacity: number,
    visibleOpacity: number,
    fadedGroups: FadedGroup[],
    selectableGroupId: string | undefined,
    groupPath: string[]
  ) => {
    for (const node of current) {
      if (node.hidden) continue;
      if (isGroupNode(node)) {
        const fades = groupFadesAsOne(node);
        visit(
          node.children,
          fades ? drawnOpacity : drawnOpacity * node.opacity,
          visibleOpacity * node.opacity,
          fades ? [...fadedGroups, { id: node.id, opacity: node.opacity }] : fadedGroups,
          selectableGroupId ?? node.id,
          [...groupPath, node.id]
        );
        continue;
      }
      flattened.push({
        item: node,
        effectiveOpacity: drawnOpacity * node.opacity,
        visibleOpacity: visibleOpacity * node.opacity,
        fadedGroups,
        selectableNodeId: selectableGroupId ?? node.id,
        groupPath,
      });
    }
  };
  visit(nodes, 1, 1, [], undefined, []);
  return flattened;
}

export function flattenLayerRows(
  nodes: CanvasNode[],
  depth = 0,
  ancestorGroupIds: string[] = []
): LayerRow[] {
  const rows: LayerRow[] = [];

  // Layers UI shows the top-most sibling first, even though document order is back-to-front.
  for (const node of nodes.slice().reverse()) {
    rows.push({
      ancestorGroupIds,
      immediateChildCount: isGroupNode(node) ? node.children.length : 0,
      depth,
      hasChildren: isGroupNode(node) && node.children.length > 0,
      node,
      selectableNodeId: node.id,
    });
    if (isGroupNode(node)) {
      rows.push(...flattenLayerRows(node.children, depth + 1, [...ancestorGroupIds, node.id]));
    }
  }

  return rows;
}

/**
 * Whether `node` is locked or holds a locked group or item anywhere below it.
 * A leaf does not inherit its group's lock, so checking the leaves alone
 * misses a locked group whose own children are unlocked.
 */
export function nodeHoldsLock(node: CanvasNode): boolean {
  return node.locked || (isGroupNode(node) && node.children.some(nodeHoldsLock));
}

/**
 * Whether the node `nodeId` sits inside a locked group, at any depth. A lock
 * pins everything inside it, so a child reached by drilling into a locked
 * group is as fixed as the group, although its own flag is clear. Together
 * with `nodeHoldsLock` this is the lock rule: a node cannot be changed from
 * the canvas when it, anything inside it, or any group around it is locked.
 */
export function hasLockedAncestor(nodes: CanvasNode[], nodeId: string): boolean {
  return getNodeEntry(nodes, nodeId)?.ancestors.some((ancestor) => ancestor.locked) ?? false;
}

export function collectLeafItems(node: CanvasNode): CanvasItem[] {
  if (isCanvasItemNode(node)) {
    return [node];
  }
  return node.children.flatMap(collectLeafItems);
}

export function cloneCanvasNode(node: CanvasNode, offset = DUPLICATE_ITEM_OFFSET): CanvasNode {
  if (isGroupNode(node)) {
    return {
      ...node,
      id: crypto.randomUUID(),
      children: node.children.map((child) => cloneCanvasNode(child, offset)),
    };
  }

  if (node.kind === 'generator') {
    // A generator covers the canvas from the origin, so a copy stays there.
    return { ...node, id: crypto.randomUUID() };
  }
  return { ...translateItem(node, offset, offset), id: crypto.randomUUID() };
}

/**
 * `node` with its lock cleared, and the locks of everything inside it. A
 * pasted or duplicated copy starts unlocked whatever it was copied from: a
 * lock left on a child would still pin the copied group (see `nodeHoldsLock`).
 */
export function unlockCanvasNode(node: CanvasNode): CanvasNode {
  if (isGroupNode(node)) {
    return { ...node, locked: false, children: node.children.map(unlockCanvasNode) };
  }
  return { ...node, locked: false };
}

/**
 * A group with `children`: the group itself when they are its own, so a group
 * whose children an operation left alone stays the same object.
 */
function withChildren(group: GroupNode, children: CanvasNode[]): GroupNode {
  return children === group.children ? group : { ...group, children };
}

// The operations below return the same node, and the same list, for every
// node they leave alone, and `nodes` itself when they change nothing (see
// `keepIdentity`).

export function updateGeneratorItemSizes(
  nodes: CanvasNode[],
  width: number,
  height: number,
): CanvasNode[] {
  function update(node: CanvasNode): CanvasNode {
    if (isGroupNode(node)) {
      return withChildren(node, mapKeepingIdentity(node.children, update));
    }
    if (node.kind === 'generator' && (node.width !== width || node.height !== height)) {
      return { ...node, width, height };
    }
    return node;
  }
  return mapKeepingIdentity(nodes, update);
}

/** The item `itemId` with `changes`; the item itself when it already holds them. */
export function updateItemNode(
  nodes: CanvasNode[],
  itemId: string,
  changes: Partial<CanvasItem>
): CanvasNode[] {
  return mapKeepingIdentity(nodes, (node) => {
    if (isGroupNode(node)) {
      return withChildren(node, updateItemNode(node.children, itemId, changes));
    }
    if (node.id !== itemId || holdsValues(node, changes)) {
      return node;
    }
    return { ...node, ...changes } as CanvasItem;
  });
}

/** The group `groupId` with `changes`; the group itself when it already holds them. */
export function updateGroupNode(
  nodes: CanvasNode[],
  groupId: string,
  changes: Partial<Pick<GroupNode, 'name' | 'opacity' | 'locked' | 'hidden'>>
): CanvasNode[] {
  return mapKeepingIdentity(nodes, (node) => {
    if (!isGroupNode(node)) {
      return node;
    }
    if (node.id === groupId) {
      return holdsValues(node, changes) ? node : { ...node, ...changes };
    }
    return withChildren(node, updateGroupNode(node.children, groupId, changes));
  });
}

export function insertNodesAt(
  nodes: CanvasNode[],
  insertedNodes: CanvasNode[],
  parentId: string | null,
  index?: number
): CanvasNode[] {
  return updateChildren(nodes, parentId, (children) => {
    const nextChildren = children.slice();
    const insertionIndex = index === undefined ? nextChildren.length : Math.max(0, Math.min(index, nextChildren.length));
    nextChildren.splice(insertionIndex, 0, ...insertedNodes);
    return nextChildren;
  });
}

/**
 * A child that takes its group's place when the group goes (dissolved down to
 * one child, or ungrouped) must look and behave as it did inside it: the
 * group's opacity multiplies into the child's, and the group's hidden and
 * locked flags carry over.
 */
function promoteOutOfGroup(group: GroupNode, child: CanvasNode): CanvasNode {
  if (group.opacity === 1 && !group.hidden && !group.locked) {
    return child;
  }
  return {
    ...child,
    opacity: child.opacity * group.opacity,
    hidden: child.hidden || group.hidden,
    locked: child.locked || group.locked,
  };
}

/**
 * The group, given its rebuilt children, or what takes its place. A group that
 * lost children is dissolved when fewer than two are left: removed when empty,
 * its child promoted when one is left. A group that lost none is kept, even
 * with one child (a file can hold one): a nested group rebuilt or promoted in
 * place is not a lost child. Returns null when the group is removed.
 */
function rebuildGroup(group: GroupNode, nextChildren: CanvasNode[]): CanvasNode | null {
  if (nextChildren.length >= 2 || nextChildren.length === group.children.length) {
    return { ...group, children: nextChildren };
  }
  if (nextChildren.length === 0) {
    return null;
  }
  return promoteOutOfGroup(group, nextChildren[0]);
}

/**
 * The nodes without those in `nodeIds`, at any depth. A group that loses
 * children is dissolved when fewer than two are left: removed when empty, its
 * child promoted when one is left. A group that loses none is kept, even with
 * one child (a file can hold one). Returns `nodes` itself when nothing was
 * removed.
 */
export function removeNodesByIds(nodes: CanvasNode[], nodeIds: Set<string>): CanvasNode[] {
  const nextNodes: CanvasNode[] = [];
  let changed = false;

  for (const node of nodes) {
    if (nodeIds.has(node.id)) {
      changed = true;
      continue;
    }

    if (!isGroupNode(node)) {
      nextNodes.push(node);
      continue;
    }

    const nextChildren = removeNodesByIds(node.children, nodeIds);
    if (nextChildren === node.children) {
      nextNodes.push(node);
      continue;
    }
    changed = true;
    const rebuilt = rebuildGroup(node, nextChildren);
    if (rebuilt) {
      nextNodes.push(rebuilt);
    }
  }

  return changed ? nextNodes : nodes;
}

/**
 * Find a specific group by ID, one that has just lost a child, and dissolve it
 * if it has fewer than 2 children. 0 children → remove the group. 1 child →
 * promote the child in place. Cascades upward: if the group is removed, its
 * parent has lost a child and is dissolved the same way when fewer than 2 are
 * left; a parent whose child was only promoted in place has lost none and is
 * kept. Groups that do not hold the target are left as they are, even with one
 * child (a file can hold one). `keepId` names a group that is about to receive
 * a node, so it is kept whatever it is left with. Returns `nodes` itself when
 * nothing changed.
 */
function dissolveGroupIfDeficient(nodes: CanvasNode[], groupId: string, keepId: string | null): CanvasNode[] {
  const result: CanvasNode[] = [];
  let changed = false;
  for (const node of nodes) {
    if (!isGroupNode(node)) {
      result.push(node);
      continue;
    }
    if (node.id === groupId) {
      if (node.children.length >= 2) {
        result.push(node); // group is fine
        continue;
      }
      changed = true;
      if (node.children.length === 0) continue; // remove empty group
      result.push(promoteOutOfGroup(node, node.children[0])); // promote sole child
      continue;
    }
    // Recurse into other groups to find the target
    const nextChildren = dissolveGroupIfDeficient(node.children, groupId, keepId);
    if (nextChildren === node.children) {
      result.push(node); // the target is not in here
      continue;
    }
    changed = true;
    // After dissolving the target inside this group, check if THIS group has
    // lost a child and is now deficient
    const rebuilt = node.id === keepId ? { ...node, children: nextChildren } : rebuildGroup(node, nextChildren);
    if (rebuilt) {
      result.push(rebuilt);
    }
  }
  return changed ? result : nodes;
}

export function getSelectionParentInfo(nodes: CanvasNode[], nodeIds: string[]) {
  const entries = nodeIds.map((nodeId) => getNodeEntry(nodes, nodeId));
  if (entries.some((entry) => !entry)) {
    return null;
  }
  const resolvedEntries = entries as NodeEntry[];
  const parentId = resolvedEntries[0].parent?.id ?? null;
  if (resolvedEntries.some((entry) => (entry.parent?.id ?? null) !== parentId)) {
    return null;
  }
  return {
    parentId,
    entries: resolvedEntries,
  };
}

function updateChildren(
  nodes: CanvasNode[],
  parentId: string | null,
  updater: (children: CanvasNode[]) => CanvasNode[]
): CanvasNode[] {
  if (parentId === null) {
    return updater(nodes);
  }
  return mapKeepingIdentity(nodes, (node) => {
    if (!isGroupNode(node)) {
      return node;
    }
    if (node.id === parentId) {
      return withChildren(node, updater(node.children));
    }
    return withChildren(node, updateChildren(node.children, parentId, updater));
  });
}

export function canGroupNodes(nodes: CanvasNode[], nodeIds: string[]): boolean {
  if (nodeIds.length < 2) {
    return false;
  }
  return Boolean(getSelectionParentInfo(nodes, nodeIds));
}

export function groupNodes(
  nodes: CanvasNode[],
  nodeIds: string[],
  groupName = DEFAULT_GROUP_NAME
): { nextNodes: CanvasNode[]; groupId: string } | null {
  const groupingParentInfo = getSelectionParentInfo(nodes, nodeIds);
  if (!groupingParentInfo) {
    return null;
  }

  const selectedIds = new Set(nodeIds);
  const group = createGroupNode([], groupName);
  // The group takes the slot of the topmost selected node, so nothing that
  // was drawn under a selected node ends up over it. Among the unselected
  // children, that slot is the topmost index less the selected nodes below it.
  const insertIndex =
    Math.max(...groupingParentInfo.entries.map((entry) => entry.index)) -
    (groupingParentInfo.entries.length - 1);

  const nextNodes = updateChildren(nodes, groupingParentInfo.parentId, (children) => {
    const selectedChildren = children.filter((child) => selectedIds.has(child.id));
    const retainedChildren = children.filter((child) => !selectedIds.has(child.id));
    const nextChildren = retainedChildren.slice();
    nextChildren.splice(insertIndex, 0, {
      ...group,
      children: selectedChildren,
    });
    return nextChildren;
  });

  return {
    nextNodes,
    groupId: group.id,
  };
}

export function canUngroupNode(nodes: CanvasNode[], groupId: string): boolean {
  const node = getNodeById(nodes, groupId);
  return Boolean(node && isGroupNode(node));
}

export function ungroupNode(
  nodes: CanvasNode[],
  groupId: string
): { nextNodes: CanvasNode[]; childIds: string[] } | null {
  const entry = getNodeEntry(nodes, groupId);
  if (!entry || !isGroupNode(entry.node)) {
    return null;
  }
  const groupNode = entry.node;
  const childIds = groupNode.children.map((child) => child.id);
  const nextNodes = updateChildren(nodes, entry.parent?.id ?? null, (children) => {
    const nextChildren = children.slice();
    nextChildren.splice(
      entry.index,
      1,
      ...groupNode.children.map((child) => promoteOutOfGroup(groupNode, child))
    );
    return nextChildren;
  });
  return { nextNodes, childIds };
}

function reorderChildren(children: CanvasNode[], nodeIds: Set<string>, mode: ReorderMode): CanvasNode[] {
  const selectedChildren = children.filter((child) => nodeIds.has(child.id));
  const unselectedChildren = children.filter((child) => !nodeIds.has(child.id));
  if (selectedChildren.length === 0) {
    return children;
  }
  if (mode === 'front') {
    return keepOrder(children, [...unselectedChildren, ...selectedChildren]);
  }
  if (mode === 'back') {
    return keepOrder(children, [...selectedChildren, ...unselectedChildren]);
  }

  // One step for every selected child: each swaps with the unselected child
  // next to it in the direction of the move. Walking from the end it moves
  // towards lets a run of selected children move as one, and a child already
  // at that end (or pressed against selected ones that are) stays put.
  const nextChildren = children.slice();
  const step = mode === 'forward' ? 1 : -1;
  const start = mode === 'forward' ? nextChildren.length - 1 : 0;
  for (let index = start; index >= 0 && index < nextChildren.length; index -= step) {
    const neighbour = nextChildren[index + step];
    if (nodeIds.has(nextChildren[index].id) && neighbour && !nodeIds.has(neighbour.id)) {
      nextChildren[index + step] = nextChildren[index];
      nextChildren[index] = neighbour;
    }
  }
  return keepOrder(children, nextChildren);
}

/** `children` itself when `reordered` holds them in the same order: a reorder that moved nothing. */
function keepOrder(children: CanvasNode[], reordered: CanvasNode[]): CanvasNode[] {
  return reordered.every((node, index) => node === children[index]) ? children : reordered;
}

export function canReorderNodes(nodes: CanvasNode[], nodeIds: string[]): boolean {
  if (nodeIds.length === 0) {
    return false;
  }
  return Boolean(getSelectionParentInfo(nodes, nodeIds));
}

export function reorderNodes(
  nodes: CanvasNode[],
  nodeIds: string[],
  mode: ReorderMode
): CanvasNode[] {
  const groupingParentInfo = getSelectionParentInfo(nodes, nodeIds);
  if (!groupingParentInfo) {
    return nodes;
  }
  return updateChildren(nodes, groupingParentInfo.parentId, (children) =>
    reorderChildren(children, new Set(nodeIds), mode)
  );
}

export function moveNode(
  nodes: CanvasNode[],
  nodeId: string,
  targetParentId: string | null,
  targetIndex: number,
): CanvasNode[] {
  const entry = getNodeEntry(nodes, nodeId);
  if (!entry) {
    return nodes;
  }

  // Prevent moving a group into itself or its own descendant
  if (targetParentId !== null) {
    if (targetParentId === nodeId) {
      return nodes;
    }
    const targetEntry = getNodeEntry(nodes, targetParentId);
    if (targetEntry && targetEntry.ancestors.some((a) => a.id === nodeId)) {
      return nodes;
    }
  }

  const sourceParentId = entry.parent?.id ?? null;

  if (sourceParentId === targetParentId) {
    // Same-parent move: splice within the children array
    return updateChildren(nodes, sourceParentId, (children) => {
      const fromIndex = children.findIndex((c) => c.id === nodeId);
      if (fromIndex === -1) return children;
      const clampedTarget = Math.max(0, Math.min(targetIndex, children.length - 1));
      if (fromIndex === clampedTarget) return children;
      const next = children.slice();
      const [moved] = next.splice(fromIndex, 1);
      next.splice(clampedTarget, 0, moved);
      return next;
    });
  }

  // Cross-parent move: remove from source, insert at target
  let result = updateChildren(nodes, sourceParentId, (children) =>
    children.filter((c) => c.id !== nodeId),
  );

  // Dissolve source group if it now has fewer than 2 children. The cascade
  // stops at the target, which may be a group around the source: it is about
  // to receive the node, so it is not left deficient.
  if (sourceParentId !== null) {
    result = dissolveGroupIfDeficient(result, sourceParentId, targetParentId);
  }

  // A target that is not in the document has nowhere to put the node, and the
  // move changes nothing rather than lose it.
  if (targetParentId !== null && !getNodeEntry(result, targetParentId)) {
    return nodes;
  }

  // Insert at target parent
  result = insertNodesAt(result, [entry.node], targetParentId, targetIndex);

  return result;
}

export function getNextDrilldownNodeId(
  nodes: CanvasNode[],
  currentNodeId: string,
  leafNodeId: string
): string | null {
  const currentEntry = getNodeEntry(nodes, currentNodeId);
  const leafEntry = getNodeEntry(nodes, leafNodeId);
  if (!currentEntry || !leafEntry || !isCanvasItemNode(leafEntry.node)) {
    return null;
  }
  if (currentNodeId === leafNodeId) {
    return leafNodeId;
  }
  const ancestorIds = leafEntry.ancestors.map((ancestor) => ancestor.id);
  const currentAncestorIndex = ancestorIds.indexOf(currentNodeId);
  if (currentAncestorIndex === -1) {
    return null;
  }
  return ancestorIds[currentAncestorIndex + 1] ?? leafNodeId;
}
