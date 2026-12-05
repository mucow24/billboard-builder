import { act } from '@testing-library/react';

import type { Point } from '../editor/geometry/transform2d';
import type { PressTarget, ScenePress } from '../editor/rendering/interaction/gestureTypes';

/*
 * Presses as the scene reports them to the interaction hook (ScenePress, 4.5
 * (3a)): a target, the native event of its mousedown, and the viewport point.
 * No parameter is optional or defaulted.
 */

/** The native event of a press with `button` and the keys given, the button held. */
export const mouseDown = (button: number, keys: { shiftKey: boolean; altKey: boolean }): MouseEvent =>
  new MouseEvent('mousedown', { button, buttons: button === 1 ? 4 : button === 2 ? 2 : 1, shiftKey: keys.shiftKey, altKey: keys.altKey });

/** A left press with no keys. */
export const leftDown = (): MouseEvent => mouseDown(0, { shiftKey: false, altKey: false });

/**
 * A press as the browser makes it: the window's pointerdown first (the
 * hook's press counter hears it before Pixi), then the target's report. A
 * press made without it shares its number with the one before, so the two
 * never pair into a double-click.
 */
export function countedPress(press: ScenePress, target: PressTarget, point: Point, nativeEvent: MouseEvent): void {
  window.dispatchEvent(new Event('pointerdown'));
  press(target, nativeEvent, point);
}

/** The keys a pointer event carries. */
export interface PointerKeys {
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

export const NO_KEYS: PointerKeys = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };

/**
 * The window's pointer events, the hook's one event source (4.5, 3b): the
 * primary mouse pointer at a client point, with `buttons` held after the
 * event and the keys given. Not wrapped in act.
 */
export function pointerMove(point: Point, buttons: number, keys: PointerKeys): void {
  window.dispatchEvent(new PointerEvent('pointermove', { clientX: point.x, clientY: point.y, buttons, ...keys }));
}

/** The last button's release: a pointerup with no button held. */
export function pointerUp(point: Point, keys: PointerKeys): void {
  window.dispatchEvent(new PointerEvent('pointerup', { clientX: point.x, clientY: point.y, button: 0, buttons: 0, ...keys }));
}

/**
 * A double-click on `target` through the hook: two counted left presses at
 * `point`, the first released at the window between them. Each step is an
 * act of its own, so it is not called inside act. `read` gives the hook's
 * current press.
 */
export function doubleClickThroughHook(read: () => ScenePress, target: PressTarget, point: Point): void {
  act(() => countedPress(read(), target, point, leftDown()));
  act(() => pointerUp(point, NO_KEYS));
  act(() => countedPress(read(), target, point, leftDown()));
}
