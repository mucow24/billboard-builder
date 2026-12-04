import type { Point } from '../../geometry/transform2d';
import type { SceneNode } from '../renderer/canvasRendererTypes';

export interface SceneEntry {
  label: string;
  /** Global coordinates: CSS pixels from the canvas's top-left corner. */
  center: Point;
}

/**
 * The middle of what a node draws, or its origin when it draws nothing (a
 * hit area alone, like the crop handles).
 */
function globalCenter(node: SceneNode): Point {
  const bounds = node.getBounds();
  if (bounds.width > 0 || bounds.height > 0) {
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  }
  const origin = node.toGlobal({ x: 0, y: 0 });
  return { x: origin.x, y: origin.y };
}

/** The visible labelled nodes at and below `root`, depth first, with their global centres. */
export function readScene(root: SceneNode): SceneEntry[] {
  const entries: SceneEntry[] = [];
  const visit = (node: SceneNode) => {
    if (!node.visible) return;
    if (node.label) entries.push({ label: node.label, center: globalCenter(node) });
    node.children.forEach(visit);
  };
  visit(root);
  return entries;
}

/** The first node labelled `label` at or below `root`, visible or not. */
export function findNode(root: SceneNode, label: string): SceneNode | null {
  if (root.label === label) return root;
  for (const child of root.children) {
    const found = findNode(child, label);
    if (found) return found;
  }
  return null;
}

/** The label of `node` or of its nearest labelled ancestor. */
export function nearestLabel(node: SceneNode | null): string | null {
  for (let current = node; current; current = current.parent) {
    if (current.label) return current.label;
  }
  return null;
}
