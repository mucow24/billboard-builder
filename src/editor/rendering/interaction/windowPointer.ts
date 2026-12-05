import type { Point } from '../../geometry/transform2d';
import {
  isCropDrag,
  type Gesture,
  type GestureContext,
  type GestureEvent,
  type GestureState,
  type PointerSample,
} from './gestureTypes';
import type { Modifiers } from './modifiers';

/*
 * The window's pointer events as gesture events (4.5): what the interaction
 * hook's one event source hands step. Pure: the hook reads the event, the
 * canvas element's rect and the clock, and dispatches what comes back.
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

/** Places a client point on the canvas, as a sample of the gesture; null without a canvas element. */
export type PlacePointer = (clientX: number, clientY: number, gesture: Gesture) => PointerSample | null;

/** Pan and the zoom box: any pointer's events reach them, and only the last button's release ends them. */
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
 * Whole pixels where today's sources gave them, as Chromium floors a mouse
 * event's coordinates: a crop drag's every point, and a session's or a
 * pending press's off the canvas (the window's mouse events carried those);
 * on the canvas, and for pan and the zoom box, the pointer's own.
 */
export function placeOnCanvas(rect: CanvasRect | null, viewport: GestureContext['viewport'], timeMs: number): PlacePointer {
  return (clientX, clientY, gesture) => {
    if (!rect) {
      return null;
    }
    const onCanvas = clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
    const exact = !isCropDrag(gesture) && (onCanvas || isViewportGesture(gesture));
    const x = exact ? clientX : Math.floor(clientX);
    const y = exact ? clientY : Math.floor(clientY);
    return sampleAt({ x: x - rect.left, y: y - rect.top }, viewport, timeMs);
  };
}

/**
 * The window's events matter while a gesture is under way, or while a press
 * a double-click may pair with is kept: a held drag off the canvas drops it.
 */
export const followsPointer = (state: GestureState) => state.gesture.kind !== 'idle' || state.lastItemPress !== null;

const CANCEL: GestureEvent = { type: 'cancel' };

/** A lost release (pointercancel, blur): the gesture is dropped. */
export const eventsOfLostRelease = (state: GestureState): GestureEvent[] => (state.gesture.kind === 'idle' ? [] : [CANCEL]);

/**
 * A pointermove. `held` is the buttons the previous pointer event held and
 * `ownBit` the bit of the button that pressed (buttonBit). A move with no
 * button held during a gesture: its release was lost. B9: a gesture belongs
 * to the button that started it; a move that lets that button go while
 * another is still held is its release (at whole pixels, as the mouseup it
 * stands for was, but for pan and the zoom box, which keep the pointer's
 * own), and any other button going down or up is a move.
 */
export function eventsOfPointerMove(
  state: GestureState,
  held: number,
  own: { bit: number; pointer: PressingPointer },
  pointer: WindowPointer,
  place: PlacePointer,
): GestureEvent[] {
  const { gesture } = state;
  const viewportGesture = isViewportGesture(gesture);
  const ownBit = own.bit;
  if (!followsPointer(state) || !fromPressingPointer(gesture, pointer, own.pointer)) {
    return [];
  }
  if (pointer.buttons === 0 && gesture.kind !== 'idle') {
    return [CANCEL];
  }
  const at = place(pointer.clientX, pointer.clientY, gesture);
  if (!at) {
    return [];
  }
  const events: GestureEvent[] = [{ type: 'move', at, buttons: pointer.buttons, mods: pointer.mods }];
  if ((held & ownBit) !== 0 && (pointer.buttons & ownBit) === 0) {
    const releasedAt = viewportGesture ? at : place(Math.floor(pointer.clientX), Math.floor(pointer.clientY), gesture);
    if (releasedAt) {
      events.push({ type: 'release', at: releasedAt, mods: pointer.mods });
    }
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
  const at = place(pointer.clientX, pointer.clientY, gesture);
  return at ? [{ type: 'release', at, mods: pointer.mods }] : eventsOfLostRelease(state);
}
