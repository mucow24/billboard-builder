import { pairDragged } from './slop';

/**
 * Double-clicks on canvas items. PixiJS federated events have no dblclick, so
 * presses are paired with `pairPress` and `dropIfDragged`, by the gesture
 * machine (its `lastItemPress`): a press is the second half of a
 * double-click only when it follows the first one on the same item closely in
 * time and place, with no other press in between, and the first one stayed a
 * click (it never turned into a drag).
 */

/**
 * Presses this far apart (ms) or more are two clicks: the one limit of every
 * double-click on the canvas, an item's, crop mode's and a drill into a group
 * from the canvas surface (decision 17, 12-05).
 */
export const DOUBLE_CLICK_MS = 400;

/** Presses further apart than this (screen pixels) are two clicks, however quick: every double-click on the canvas. */
export const DOUBLE_CLICK_MAX_POINTER_DELTA = 6;

/** A press on an item that may become the first half of a double-click. */
export interface ItemPress {
  itemId: string;
  /** What the press selects: the double-click drills from it when the selection has not caught up. */
  nodeId: string;
  /** When it was made, in ms: its event's `timeStamp`, not when the page got to it. */
  at: number;
  /** Where, in client (screen) pixels. */
  clientX: number;
  clientY: number;
  /** Its place among all presses on the page, counted from any target. */
  pressSerial: number;
}

/** Whether `press` makes a double-click with the earlier press `first`. */
export function isItemDoubleClick(first: ItemPress | null, press: ItemPress): boolean {
  return Boolean(
    first &&
      first.itemId === press.itemId &&
      press.pressSerial === first.pressSerial + 1 &&
      press.at - first.at < DOUBLE_CLICK_MS &&
      Math.hypot(press.clientX - first.clientX, press.clientY - first.clientY) <=
        DOUBLE_CLICK_MAX_POINTER_DELTA,
  );
}

/**
 * What a press does to the pairing: whether it completes a double-click with
 * `last`, the press kept so far, and the press to keep for the next one. A
 * double-click uses both presses up; any other press may be the first half of
 * the next one.
 */
export function pairPress(
  last: ItemPress | null,
  press: ItemPress,
): { last: ItemPress | null; isDouble: boolean } {
  return isItemDoubleClick(last, press)
    ? { last: null, isDouble: true }
    : { last: press, isDouble: false };
}

/**
 * The press to keep after a pointer move: none once the pointer, with the
 * primary button held, has dragged away from it.
 */
export function dropIfDragged(
  last: ItemPress | null,
  move: { buttons: number; clientX: number; clientY: number },
): ItemPress | null {
  return last && move.buttons & 1 && pairDragged({ x: last.clientX, y: last.clientY }, { x: move.clientX, y: move.clientY })
    ? null
    : last;
}
