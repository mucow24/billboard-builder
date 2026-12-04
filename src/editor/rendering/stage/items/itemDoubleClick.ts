import { PICKUP_DRAG_THRESHOLD } from '../../interaction/interactionSession';

/**
 * Double-clicks on canvas items. PixiJS federated events have no dblclick, so
 * the item layer and the crop overlay pair presses themselves, both with
 * `pairPress` and `dropIfDragged`: a press is the second half of a
 * double-click only when it follows the first one on the same item closely in
 * time and place, with no other press in between, and the first one stayed a
 * click (it never turned into a drag).
 */

/** Presses on one item further apart than this (ms) are two clicks. */
export const ITEM_DOUBLE_CLICK_MS = 400;

/**
 * Presses further apart than this (screen pixels) are two clicks, however
 * quick: the same distance as the stage-surface double-click on a group.
 */
export const ITEM_DOUBLE_CLICK_MAX_POINTER_DELTA = 6;

/** A press on an item that may become the first half of a double-click. */
export interface ItemPress {
  itemId: string;
  /** When it happened, in ms. */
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
      press.at - first.at < ITEM_DOUBLE_CLICK_MS &&
      Math.hypot(press.clientX - first.clientX, press.clientY - first.clientY) <=
        ITEM_DOUBLE_CLICK_MAX_POINTER_DELTA,
  );
}

/**
 * Whether the pointer, with the button still held since `press`, has moved
 * far enough from it for the press to be a drag, and so no longer the first
 * half of a double-click.
 */
export function itemPressBecameDrag(press: ItemPress, clientX: number, clientY: number): boolean {
  return Math.hypot(clientX - press.clientX, clientY - press.clientY) >= PICKUP_DRAG_THRESHOLD;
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
  return last && move.buttons & 1 && itemPressBecameDrag(last, move.clientX, move.clientY)
    ? null
    : last;
}

/**
 * Keeps the pairing up to date from `target` (the window) until the returned
 * function is called. Every press is counted in the capture phase, before
 * Pixi sees it, so a press anywhere in between - blank canvas, a handle,
 * another item - breaks a pair; a press whose held pointer moves away is a
 * drag, and dropped.
 */
export function trackPresses(
  target: EventTarget,
  lastClickRef: { current: ItemPress | null },
  pressSerialRef: { current: number },
): () => void {
  const countPress = () => {
    pressSerialRef.current += 1;
  };
  const dropDraggedPress = (event: Event) => {
    lastClickRef.current = dropIfDragged(lastClickRef.current, event as PointerEvent);
  };
  target.addEventListener('pointerdown', countPress, true);
  target.addEventListener('pointermove', dropDraggedPress, true);
  return () => {
    target.removeEventListener('pointerdown', countPress, true);
    target.removeEventListener('pointermove', dropDraggedPress, true);
  };
}
