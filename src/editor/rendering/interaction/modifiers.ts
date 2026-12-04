/**
 * The modifier keys of one input event, as raw keys. Ctrl, Shift and Alt each
 * mean different things per gesture kind, so sessions carry the keys, and the
 * functions below give them their meaning for a gesture's press, its moves
 * and its release. Meta is not read there: Ctrl is the key on every platform.
 * The scene still reads Alt raw to break an item's double-click pairing
 * (PixiItemView.tsx), until 4.5 moves the pairing into the gesture machine.
 */
export interface Modifiers {
  readonly shift: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
}

export const NO_MODIFIERS: Modifiers = { shift: false, ctrl: false, alt: false };

export function modifiersOf(event: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean }): Modifiers {
  return { shift: Boolean(event.shiftKey), ctrl: Boolean(event.ctrlKey), alt: Boolean(event.altKey) };
}

/** Ctrl turns snapping off, for every gesture kind (rotations and the marquee never snap anyway). */
export const snapOff = (modifiers: Modifiers): boolean => modifiers.ctrl;

/** Shift constrains: a square, an axis lock, angle steps, the aspect ratio. */
export const constrain = (modifiers: Modifiers): boolean => modifiers.shift;

/** Alt on a corner handle of a resize scales what is inside the boxes (never in crop mode). */
export const scaleContents = (modifiers: Modifiers): boolean => modifiers.alt;

/** Alt with the primary button: a press cycles the selection through the items under the pointer. */
export const cyclesSelection = (modifiers: Modifiers, button: number): boolean => modifiers.alt && button === 0;

/** Shift: a press on an item adds it to the selection or takes it out. */
export const togglesSelection = (modifiers: Modifiers): boolean => modifiers.shift;
