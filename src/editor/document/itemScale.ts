import type { CanvasItem } from './documentTypes';

/**
 * What scaleX and scaleY mean, for every kind of item: the item is drawn
 * `width * scaleX` by `height * scaleY`. Width % and Height % in the inspector
 * set the scale and leave width and height alone, so the percentage stays
 * with the item until something sets its size outright (a resize handle, the
 * W and H boxes), which folds the scale into the box and puts it back to 1.
 *
 * Everything inside the box is in drawn units already: the vertices of a
 * polygon and the sourceTransform of an image do not get multiplied again.
 */
export function getDrawnSize(item: Pick<CanvasItem, 'width' | 'height' | 'scaleX' | 'scaleY'>): {
  width: number;
  height: number;
} {
  return { width: item.width * item.scaleX, height: item.height * item.scaleY };
}

/**
 * The same item with its scale folded into width and height, for code that
 * draws from those two: it is drawn exactly as the item it was made from.
 */
export function bakeItemScale<T extends CanvasItem>(item: T): T {
  if (item.scaleX === 1 && item.scaleY === 1) {
    return item;
  }
  return { ...item, ...getDrawnSize(item), scaleX: 1, scaleY: 1 };
}
