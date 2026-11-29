export function toggleSelectionNode(selectedNodeIds: string[], nodeId: string): string[] {
  return selectedNodeIds.includes(nodeId)
    ? selectedNodeIds.filter((id) => id !== nodeId)
    : [...selectedNodeIds, nodeId];
}

export function normalizeSelectionForNodes(selectedNodeIds: string[], nodes: ReadonlyArray<{ id: string }>): string[] {
  const selectableIds = new Set(nodes.map((node) => node.id));
  const seen = new Set<string>();
  return selectedNodeIds.filter((id) => {
    if (!selectableIds.has(id) || seen.has(id)) {
      return false;
    }
    seen.add(id);
    return true;
  });
}

/**
 * The ids Ctrl+A selects: every top-level node the user can see and change. A
 * hidden one is left out, so that Delete or the arrow keys after Ctrl+A do not
 * act on layers that are not on the canvas.
 */
export function selectAllNodes(
  nodes: ReadonlyArray<{ id: string; locked?: boolean; hidden?: boolean }>
): string[] {
  return nodes.filter((node) => !node.locked && !node.hidden).map((node) => node.id);
}
