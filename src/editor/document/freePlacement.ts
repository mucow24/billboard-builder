import type { CanvasNode } from './documentTypes';
import { collectLeafItems, DUPLICATE_ITEM_OFFSET } from './sceneGraph';

/**
 * Where a new item placed at `start` goes so that it does not sit exactly on
 * an item already there: `start`, or the first point down and to the right of
 * it, a duplicate's offset at a time, where no item has its corner. An image
 * added twice then shows as two, as a pasted copy does.
 */
export function freePlacement(nodes: CanvasNode[], start: { x: number; y: number }): { x: number; y: number } {
  const taken = new Set(nodes.flatMap(collectLeafItems).map((item) => `${item.x},${item.y}`));
  let { x, y } = start;
  while (taken.has(`${x},${y}`)) {
    x += DUPLICATE_ITEM_OFFSET;
    y += DUPLICATE_ITEM_OFFSET;
  }
  return { x, y };
}
