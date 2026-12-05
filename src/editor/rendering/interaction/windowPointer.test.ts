import { describe, expect, it } from 'vitest';

import { IDLE_STATE } from './gesture';
import type { Gesture, GestureState } from './gestureTypes';
import { NO_MODIFIERS } from './modifiers';
import {
  buttonBit,
  eventsOfLostRelease,
  eventsOfPointerMove,
  eventsOfPointerUp,
  listensAt,
  placeOnCanvas,
  rightPressedDuringGesture,
  type WindowPointer,
} from './windowPointer';

// The window's pointer events as gesture events (4.5, step 6): the pure half
// of the hook's one event source. The hook's wiring of it is
// useCanvasInteraction.sources.test.tsx.

const VIEWPORT = { zoom: 2, pan: { x: 10, y: 20 }, size: { width: 1280, height: 720 } };
const RECT = { left: 100, top: 50, right: 900, bottom: 650 };
const place = placeOnCanvas(RECT, VIEWPORT, 7);

const stateOf = (gesture: Gesture): GestureState => ({ ...IDLE_STATE, gesture });
const pendingMarquee = stateOf({ kind: 'pending-marquee', start: { x: 0, y: 0 } });
const pan = stateOf({ kind: 'pan', start: { x: 0, y: 0 }, startPan: { x: 0, y: 0 } });

const pointer = (clientX: number, clientY: number, buttons: number, isPrimary: boolean): WindowPointer => ({
  clientX,
  clientY,
  buttons,
  pointerId: 1,
  isPrimary,
  mods: NO_MODIFIERS,
});

/** The button that pressed, from a press whose event carried no pointer id. */
const LEFT = { bit: buttonBit(0), pointer: null };
const MIDDLE = { bit: buttonBit(1), pointer: null };

// Review item 6: after a plain item click the kept press pairs for 400 ms;
// past that a window event can change nothing, so it is not stepped.
describe('listensAt', () => {
  const kept: GestureState = {
    ...IDLE_STATE,
    lastItemPress: { itemId: 'a', nodeId: 'a', at: 1000, clientX: 0, clientY: 0, pressSerial: 1 },
  };

  it('listens while a gesture is under way, and while a kept press can still pair', () => {
    expect(listensAt(IDLE_STATE, 1000)).toBe(false);
    expect(listensAt(pendingMarquee, 999_999)).toBe(true);
    expect(listensAt(kept, 1399)).toBe(true);
    expect(listensAt(kept, 1400)).toBe(false);
  });
});

describe('placeOnCanvas', () => {
  it('places a point on the canvas at its fractions, in the viewport and on the canvas', () => {
    expect(place(300.5, 150.25)).toEqual({
      viewport: { x: 200.5, y: 100.25 },
      canvas: { x: 95.25, y: 40.125 },
      timeMs: 7,
    });
  });

  // The fractional-coordinates declared commit: before it, a point off the
  // canvas, and a crop drag's everywhere, were floored to whole pixels.
  it('places a point off the canvas at its fractions too', () => {
    expect(place(950.7, 150.25)?.viewport).toEqual({ x: 850.7, y: 100.25 });
  });

  it('places nothing without a canvas element', () => {
    expect(placeOnCanvas(null, VIEWPORT, 7)(300, 150)).toBeNull();
  });
});

describe('eventsOfPointerMove', () => {
  it('gives nothing while no gesture is under way and no press is kept', () => {
    expect(eventsOfPointerMove(IDLE_STATE, 1, LEFT, pointer(300, 150, 1, true), place)).toEqual([]);
  });

  it('takes the primary pointer\'s moves, and any pointer\'s for pan and the zoom box', () => {
    expect(eventsOfPointerMove(pendingMarquee, 1, LEFT, pointer(300, 150, 1, false), place)).toEqual([]);
    expect(eventsOfPointerMove(pan, 4, MIDDLE, pointer(300, 150, 4, false), place).map((event) => event.type)).toEqual(['move']);
  });

  it('drops a gesture on a move with no button held: its release was lost', () => {
    expect(eventsOfPointerMove(pendingMarquee, 1, LEFT, pointer(300, 150, 0, true), place)).toEqual([{ type: 'cancel' }]);
  });

  it('turns a move that lets the pressing button go, another still held, into a move and a release at its point (B9)', () => {
    const events = eventsOfPointerMove(pendingMarquee, 3, LEFT, pointer(300.5, 150.5, 2, true), place);
    expect(events).toEqual([
      { type: 'move', at: place(300.5, 150.5), buttons: 2, mods: NO_MODIFIERS },
      { type: 'release', at: place(300.5, 150.5), mods: NO_MODIFIERS },
    ]);
  });

  it('takes another button going down or up as a move (B9)', () => {
    expect(eventsOfPointerMove(pendingMarquee, 3, LEFT, pointer(300, 150, 1, true), place).map((event) => event.type)).toEqual(['move']);
    expect(eventsOfPointerMove(pendingMarquee, 1, LEFT, pointer(300, 150, 3, true), place).map((event) => event.type)).toEqual(['move']);
    expect(eventsOfPointerMove(pan, 5, MIDDLE, pointer(300, 150, 4, true), place).map((event) => event.type)).toEqual(['move']);
  });

  it('ends a middle-button pan when the middle button comes up with the left still held, at the pointer\'s fractions (B9)', () => {
    expect(eventsOfPointerMove(pan, 5, MIDDLE, pointer(300.5, 150.5, 1, true), place)).toEqual([
      { type: 'move', at: place(300.5, 150.5), buttons: 1, mods: NO_MODIFIERS },
      { type: 'release', at: place(300.5, 150.5), mods: NO_MODIFIERS },
    ]);
  });

  it('notes a right press during a gesture, and none with no gesture or a right already held (B9\'s context menu)', () => {
    expect(rightPressedDuringGesture(pendingMarquee, 1, pointer(300, 150, 3, true))).toBe(true);
    expect(rightPressedDuringGesture(pendingMarquee, 3, pointer(300, 150, 3, true))).toBe(false);
    expect(rightPressedDuringGesture(IDLE_STATE, 0, pointer(300, 150, 2, true))).toBe(false);
  });

  it('maps each button to its bit in buttons', () => {
    expect([0, 1, 2, 3, 4].map(buttonBit)).toEqual([1, 4, 2, 8, 16]);
  });

  it('gives nothing without a canvas element to place the move on', () => {
    expect(eventsOfPointerMove(pendingMarquee, 1, LEFT, pointer(300, 150, 1, true), placeOnCanvas(null, VIEWPORT, 7))).toEqual([]);
  });
});

// D-P: with the pressing pointer's id recorded, only that pointer's events
// reach step, whatever isPrimary says; another pointer's release, or a move
// of it with no button, changes nothing.
describe('the pressing pointer (D-P)', () => {
  const pressedBy1 = { bit: buttonBit(0), pointer: 1 };
  const second = (buttons: number) => ({ ...pointer(300, 150, buttons, true), pointerId: 2 });

  it('takes the pressing pointer\'s events only', () => {
    expect(eventsOfPointerMove(pendingMarquee, 1, pressedBy1, second(1), place)).toEqual([]);
    expect(eventsOfPointerMove(pendingMarquee, 1, pressedBy1, second(0), place)).toEqual([]);
    expect(eventsOfPointerUp(pendingMarquee, 1, second(0), place)).toEqual([]);
    expect(eventsOfPointerUp(pan, 1, second(0), place)).toEqual([]);
    expect(eventsOfPointerUp(pendingMarquee, 1, { ...pointer(300, 150, 0, false), pointerId: 1 }, place).map((event) => event.type)).toEqual(['release']);
  });
});

describe('eventsOfPointerUp and eventsOfLostRelease', () => {
  it('releases at the pointer, the primary pointer\'s for a session and any for pan', () => {
    expect(eventsOfPointerUp(pendingMarquee, null, pointer(300, 150, 0, true), place)).toEqual([
      { type: 'release', at: place(300, 150), mods: NO_MODIFIERS },
    ]);
    expect(eventsOfPointerUp(pendingMarquee, null, pointer(300, 150, 0, false), place)).toEqual([]);
    expect(eventsOfPointerUp(pan, null, pointer(300, 150, 0, false), place).map((event) => event.type)).toEqual(['release']);
    expect(eventsOfPointerUp(IDLE_STATE, null, pointer(300, 150, 0, true), place)).toEqual([]);
  });

  it('drops the gesture when there is no canvas element to place the release on', () => {
    expect(eventsOfPointerUp(pendingMarquee, null, pointer(300, 150, 0, true), placeOnCanvas(null, VIEWPORT, 7))).toEqual([{ type: 'cancel' }]);
  });

  it('drops a gesture on a lost release, and gives nothing with none', () => {
    expect(eventsOfLostRelease(pendingMarquee)).toEqual([{ type: 'cancel' }]);
    expect(eventsOfLostRelease(IDLE_STATE)).toEqual([]);
  });
});
