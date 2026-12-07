import type { Point } from '../../geometry/transform2d';
import {
  type Gesture,
  type GestureContext,
  type GestureEvent,
  type GestureState,
  type PointerSample,
} from './gestureTypes';
import { DOUBLE_CLICK_MS } from './itemDoubleClick';
import type { Modifiers } from './modifiers';

/*
 * The window's pointer events as gesture events (4.5): what the interaction
 * hook's one event source hands step. Pure: the hook reads the event (its
 * time is the event's own, PointerSample.timeMs) and the canvas element's
 * rect, and dispatches what comes back.
 */

/** What the hook reads of a window pointer event. */
export interface WindowPointer {
  clientX: number;
  clientY: number;
  /** The buttons held after the event. */
  buttons: number;
  pointerId: number;
  isPrimary: boolean;
  mods: Modifiers;
}

/**
 * The pointer that pressed, as the hook recorded it: its id, or null when the
 * press's event carried none (a plain mouse event, as tests make).
 */
export type PressingPointer = number | null;

/**
 * D-P: only the pressing pointer's events reach step, so the lost-release
 * rule (no button held) is the gesture's own pointer's. A press with no id
 * keeps the filter before D-P: the primary pointer's events, and any
 * pointer's for pan and the zoom box.
 */
export function fromPressingPointer(gesture: Gesture, pointer: WindowPointer, pressing: PressingPointer): boolean {
  return pressing !== null ? pointer.pointerId === pressing : pointer.isPrimary || isViewportGesture(gesture);
}

/** A button's bit in a pointer event's `buttons`: left 1, middle 4, right 2, back 8, forward 16. */
export function buttonBit(button: number): number {
  if (button === 1) return 4;
  if (button === 2) return 2;
  return 1 << button;
}

/** The canvas element's rect on the page. */
export interface CanvasRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Places a client point on the canvas as a sample; null without a canvas element. */
export type PlacePointer = (clientX: number, clientY: number) => PointerSample | null;

/** Pan and the zoom box: with no pressing pointer recorded, any pointer's events reach them. */
const isViewportGesture = (gesture: Gesture) => gesture.kind === 'pan' || gesture.kind === 'zoom-box';

/** A sample at a viewport point, in the viewport the context gives. */
export function sampleAt(viewportPoint: Point, viewport: GestureContext['viewport'], timeMs: number): PointerSample {
  return {
    viewport: viewportPoint,
    canvas: {
      x: (viewportPoint.x - viewport.pan.x) / viewport.zoom,
      y: (viewportPoint.y - viewport.pan.y) / viewport.zoom,
    },
    timeMs,
  };
}

/**
 * The pointer's own point, fractions and all, on the canvas and off it, for
 * every gesture (the fractional-coordinates declared commit: before, a crop
 * drag's every point and a session's or pending press's off the canvas were
 * floored to whole pixels, as the window's mouse events gave them).
 */
export function placeOnCanvas(rect: CanvasRect | null, viewport: GestureContext['viewport'], timeMs: number): PlacePointer {
  return (clientX, clientY) => (rect ? sampleAt({ x: clientX - rect.left, y: clientY - rect.top }, viewport, timeMs) : null);
}

/**
 * The window's events matter while a gesture is under way, or while a press
 * a double-click may pair with is kept: a held drag off the canvas drops it.
 */
export const followsPointer = (state: GestureState) => state.gesture.kind !== 'idle' || state.lastItemPress !== null;

/**
 * Whether a window pointer event made at `now` (its `timeStamp`, the clock of
 * the kept press) can change anything: a gesture is under way, or the kept
 * press can still pair (it pairs within DOUBLE_CLICK_MS). Past that, the hook
 * neither measures the canvas nor steps the machine for it.
 */
export const listensAt = (state: GestureState, now: number) =>
  state.gesture.kind !== 'idle' || (state.lastItemPress !== null && now - state.lastItemPress.at < DOUBLE_CLICK_MS);

const CANCEL: GestureEvent = { type: 'cancel' };

/** A lost release (pointercancel, blur): the gesture is dropped. */
export const eventsOfLostRelease = (state: GestureState): GestureEvent[] => (state.gesture.kind === 'idle' ? [] : [CANCEL]);

/**
 * A pointermove. `held` is the buttons the previous pointer event held and
 * `ownBit` the bit of the button that pressed (buttonBit). A move with no
 * button held during a gesture: its release was lost. B9: a gesture belongs
 * to the button that started it; a move that lets that button go while
 * another is still held is its release, at the move's point, and any
 * other button going down or up is a move.
 */
export function eventsOfPointerMove(
  state: GestureState,
  held: number,
  own: { bit: number; pointer: PressingPointer },
  pointer: WindowPointer,
  place: PlacePointer,
): GestureEvent[] {
  const { gesture } = state;
  const ownBit = own.bit;
  if (!followsPointer(state) || !fromPressingPointer(gesture, pointer, own.pointer)) {
    return [];
  }
  if (pointer.buttons === 0 && gesture.kind !== 'idle') {
    return [CANCEL];
  }
  const at = place(pointer.clientX, pointer.clientY);
  if (!at) {
    return [];
  }
  const events: GestureEvent[] = [{ type: 'move', at, buttons: pointer.buttons, mods: pointer.mods }];
  if ((held & ownBit) !== 0 && (pointer.buttons & ownBit) === 0) {
    events.push({ type: 'release', at, mods: pointer.mods });
  }
  return events;
}

/**
 * Whether a right button pressed while a gesture runs has gone down with this
 * move (B9): the browser's context menu is held back on the canvas until it
 * has come up. A right press with no gesture under way opens it as always.
 */
export const rightPressedDuringGesture = (state: GestureState, held: number, pointer: WindowPointer) =>
  state.gesture.kind !== 'idle' && (held & 2) === 0 && (pointer.buttons & 2) !== 0;

/** A pointerup: the release, or with no canvas element to place it on, dropped as a lost release is. */
export function eventsOfPointerUp(state: GestureState, pressing: PressingPointer, pointer: WindowPointer, place: PlacePointer): GestureEvent[] {
  const { gesture } = state;
  if (!followsPointer(state) || !fromPressingPointer(gesture, pointer, pressing)) {
    return [];
  }
  const at = place(pointer.clientX, pointer.clientY);
  return at ? [{ type: 'release', at, mods: pointer.mods }] : eventsOfLostRelease(state);
}
