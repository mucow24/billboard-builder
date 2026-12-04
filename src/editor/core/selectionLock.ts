import { getNodeEntry, hasLockedAncestor, isGroupNode } from '../document/sceneGraph';
import type { CanvasNode } from '../document/documentTypes';
import type { EditorAction } from './editorActions';

export type SelectionLockState = 'locked' | 'unlocked' | 'mixed';

type LockCommand = Extract<EditorAction, { type: 'update_node' | 'update_group' }>;

function combineLockStates(states: SelectionLockState[]): SelectionLockState {
  if (states.every((state) => state === 'locked')) {
    return 'locked';
  }
  return states.every((state) => state === 'unlocked') ? 'unlocked' : 'mixed';
}

/**
 * Whether `node` is pinned where it is: locked itself, or inside a locked
 * group at any depth (`rootNodes` is the layer tree it comes from). Nudging,
 * moving a vertex and deleting a vertex all leave a pinned node alone.
 */
export function isNodePinned(rootNodes: CanvasNode[], node: CanvasNode): boolean {
  return node.locked || hasLockedAncestor(rootNodes, node.id);
}

/**
 * Lock state of one node as the user experiences it. A group counts as locked
 * through its own flag or because everything inside it is locked, and as
 * mixed when only part of its contents is locked: the canvas refuses to move
 * a group that holds any locked item, so "unlocked" would be a lie there.
 */
export function getNodeLockState(node: CanvasNode): SelectionLockState {
  if (node.locked) {
    return 'locked';
  }
  if (!isGroupNode(node) || node.children.length === 0) {
    return 'unlocked';
  }
  return combineLockStates(node.children.map(getNodeLockState));
}

/**
 * Lock state of a whole selection, or null when nothing is selected. A node
 * inside a locked group (one drilled into on the canvas) reads as locked, as
 * the canvas treats it; `rootNodes` is the layer tree the nodes come from.
 */
export function getSelectionLockState(
  nodes: CanvasNode[],
  rootNodes: CanvasNode[] = [],
): SelectionLockState | null {
  return nodes.length === 0
    ? null
    : combineLockStates(
        nodes.map((node) => (hasLockedAncestor(rootNodes, node.id) ? 'locked' : getNodeLockState(node))),
      );
}

function setLockedCommand(node: CanvasNode, locked: boolean): LockCommand {
  return isGroupNode(node)
    ? { type: 'update_group', groupId: node.id, changes: { locked } }
    : { type: 'update_node', itemId: node.id, changes: { locked } };
}

function collectUnlockCommands(node: CanvasNode): LockCommand[] {
  const own = node.locked ? [setLockedCommand(node, false)] : [];
  return isGroupNode(node) ? [...own, ...node.children.flatMap(collectUnlockCommands)] : own;
}

/**
 * Commands that bring every given node to one lock state.
 *
 * Locking sets each node's own flag only, which is enough to pin a group and
 * keeps the individual locks inside it. Unlocking also clears every lock
 * inside a group, since a group stays immovable while any descendant is
 * locked, and every lock on a group around a node (from `rootNodes`, the
 * layer tree), since a node stays pinned while a group it sits in is locked.
 * That unlocks the rest of such a group too.
 */
export function buildSelectionLockCommands(
  nodes: CanvasNode[],
  locked: boolean,
  rootNodes: CanvasNode[] = [],
): LockCommand[] {
  if (locked) {
    return nodes.filter((node) => !node.locked).map((node) => setLockedCommand(node, true));
  }
  const lockedAncestors = new Map<string, CanvasNode>();
  for (const node of nodes) {
    for (const ancestor of getNodeEntry(rootNodes, node.id)?.ancestors ?? []) {
      if (ancestor.locked) {
        lockedAncestors.set(ancestor.id, ancestor);
      }
    }
  }
  const commands = [
    ...[...lockedAncestors.values()].map((ancestor) => setLockedCommand(ancestor, false)),
    ...nodes.flatMap(collectUnlockCommands),
  ];
  const seen = new Set<string>();
  return commands.filter((command) => {
    const id = command.type === 'update_group' ? command.groupId : command.itemId;
    if (seen.has(id)) {
      return false;
    }
    seen.add(id);
    return true;
  });
}
