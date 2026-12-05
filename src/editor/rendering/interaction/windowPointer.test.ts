import { describe, expect, it } from 'vitest';

import { IDLE_STATE } from './gesture';
import type { Gesture, GestureState } from './gestureTypes';
import { NO_MODIFIERS } from './modifiers';
import {
  eventsOfLostRelease,
  eventsOfPointerMove,
  eventsOfPointerUp,
  placeOnCanvas,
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
const cropPan = { kind: 'crop-pan' } as Gesture;

const pointer = (clientX: number, clientY: number, buttons: number, isPrimary: boolean, overDisabledControl: boolean): WindowPointer => ({
  clientX,
  clientY,
  buttons,
  isPrimary,
  overDisabledControl,
  mods: NO_MODIFIERS,
});

describe('placeOnCanvas', () => {
  it('places a point on the canvas at its fractions, in the viewport and on the canvas', () => {
    expect(place(300.5, 150.25, pendingMarquee.gesture)).toEqual({
      viewport: { x: 200.5, y: 100.25 },
      canvas: { x: 95.25, y: 40.125 },
      timeMs: 7,
    });
  });

  it('floors a point off the canvas, and a crop drag\'s everywhere; pan and the zoom box keep the fractions', () => {
    expect(place(950.7, 150.25, pendingMarquee.gesture)?.viewport).toEqual({ x: 850, y: 100 });
    expect(place(300.5, 150.25, cropPan)?.viewport).toEqual({ x: 200, y: 100 });
    expect(place(950.7, 150.25, pan.gesture)?.viewport).toEqual({ x: 850.7, y: 100.25 });
  });

  it('places nothing without a canvas element', () => {
    expect(placeOnCanvas(null, VIEWPORT, 7)(300, 150, pendingMarquee.gesture)).toBeNull();
  });
});

describe('eventsOfPointerMove', () => {
  it('gives nothing while no gesture is under way and no press is kept', () => {
    expect(eventsOfPointerMove(IDLE_STATE, 1, pointer(300, 150, 1, true, false), place)).toEqual([]);
  });

  it('takes the primary pointer\'s moves, and any pointer\'s for pan and the zoom box', () => {
    expect(eventsOfPointerMove(pendingMarquee, 1, pointer(300, 150, 1, false, false), place)).toEqual([]);
    expect(eventsOfPointerMove(pan, 4, pointer(300, 150, 4, false, false), place).map((event) => event.type)).toEqual(['move']);
  });

  it('drops a gesture on a move with no button held: its release was lost', () => {
    expect(eventsOfPointerMove(pendingMarquee, 1, pointer(300, 150, 0, true, false), place)).toEqual([{ type: 'cancel' }]);
  });

  it('turns a move that lets a held button go into a move and a release at whole pixels (the chord)', () => {
    const events = eventsOfPointerMove(pendingMarquee, 3, pointer(300.5, 150.5, 1, true, false), place);
    expect(events).toEqual([
      { type: 'move', at: place(300.5, 150.5, pendingMarquee.gesture), buttons: 1, mods: NO_MODIFIERS },
      { type: 'release', at: place(300, 150, pendingMarquee.gesture), mods: NO_MODIFIERS },
    ]);
  });

  it('keeps the chord\'s move but no release over a disabled control, and for pan', () => {
    expect(eventsOfPointerMove(pendingMarquee, 3, pointer(300, 150, 1, true, true), place).map((event) => event.type)).toEqual(['move']);
    expect(eventsOfPointerMove(pan, 5, pointer(300, 150, 4, true, false), place).map((event) => event.type)).toEqual(['move']);
  });

  it('gives nothing without a canvas element to place the move on', () => {
    expect(eventsOfPointerMove(pendingMarquee, 1, pointer(300, 150, 1, true, false), placeOnCanvas(null, VIEWPORT, 7))).toEqual([]);
  });
});

describe('eventsOfPointerUp and eventsOfLostRelease', () => {
  it('releases at the pointer, the primary pointer\'s for a session and any for pan', () => {
    expect(eventsOfPointerUp(pendingMarquee, pointer(300, 150, 0, true, false), place)).toEqual([
      { type: 'release', at: place(300, 150, pendingMarquee.gesture), mods: NO_MODIFIERS },
    ]);
    expect(eventsOfPointerUp(pendingMarquee, pointer(300, 150, 0, false, false), place)).toEqual([]);
    expect(eventsOfPointerUp(pan, pointer(300, 150, 0, false, false), place).map((event) => event.type)).toEqual(['release']);
    expect(eventsOfPointerUp(IDLE_STATE, pointer(300, 150, 0, true, false), place)).toEqual([]);
  });

  it('drops the gesture when there is no canvas element to place the release on', () => {
    expect(eventsOfPointerUp(pendingMarquee, pointer(300, 150, 0, true, false), placeOnCanvas(null, VIEWPORT, 7))).toEqual([{ type: 'cancel' }]);
  });

  it('drops a gesture on a lost release, and gives nothing with none', () => {
    expect(eventsOfLostRelease(pendingMarquee)).toEqual([{ type: 'cancel' }]);
    expect(eventsOfLostRelease(IDLE_STATE)).toEqual([]);
  });
});
