/**
 * The modifier keys of one input event, as raw keys. Ctrl, Shift and Alt each
 * mean different things per gesture kind, so sessions carry the keys, and the
 * functions below give them their meaning for a gesture's moves and its
 * release. Meta is not read there: Ctrl is the key on every platform.
 *
 * A press still reads its keys raw: Alt-cycling (isSelectionCycleClick in
 * useCanvasInteractionSession.ts, and PixiItemView.tsx) and the Shift toggle
 * (handleItemPointerDown). Those reads move here in step E8c of the plan to A.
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

/** Shift constrains: a square, an axis lock, angle steps, the aspect ratio, a polygon vertex to the line to a neighbor. */
export const constrain = (modifiers: Modifiers): boolean => modifiers.shift;

/** Alt on a corner handle of a resize scales what is inside the boxes (never in crop mode). */
export const scaleContents = (modifiers: Modifiers): boolean => modifiers.alt;
