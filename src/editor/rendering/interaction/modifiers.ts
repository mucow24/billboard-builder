/**
 * The modifier keys of one input event, as raw keys. Ctrl, Shift and Alt each
 * mean different things per gesture kind, so sessions carry the keys, and the
 * functions below give them their meaning for a gesture's press, its moves
 * and its release. Meta is read only as macOS's Cmd (`command`), which does
 * there what Ctrl does elsewhere (decided by Mike, 2026-12-04, B1).
 * The scene still reads Alt raw to break an item's double-click pairing
 * (PixiItemView.tsx), until 4.5 moves the pairing into the gesture machine.
 */
export interface Modifiers {
  readonly shift: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  /** Cmd on macOS. Always false elsewhere, where Meta is the system's key (Windows, Super). */
  readonly command: boolean;
}

export const NO_MODIFIERS: Modifiers = { shift: false, ctrl: false, alt: false, command: false };

/**
 * The keys of one input event. `mac` is the platform, read by the listener
 * (input/platform.ts) and never by step: on macOS Meta is Cmd, elsewhere it
 * is not read.
 */
export function modifiersOf(
  event: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean },
  mac: boolean,
): Modifiers {
  return {
    shift: Boolean(event.shiftKey),
    ctrl: Boolean(event.ctrlKey),
    alt: Boolean(event.altKey),
    command: mac && Boolean(event.metaKey),
  };
}

/**
 * Ctrl turns snapping off, for every gesture kind (rotations and the marquee
 * never snap anyway), and so does Cmd on macOS (B1). On a Mac the browser
 * makes a press with Ctrl held a secondary click, which opens the context
 * menu and starts no drag, so Cmd is the key there; Ctrl pressed once the
 * drag runs still turns snapping off.
 */
export const snapOff = (modifiers: Modifiers): boolean => modifiers.ctrl || modifiers.command;

/** Shift constrains: a square, an axis lock, angle steps, the aspect ratio, a polygon vertex to the line to a neighbor. */
export const constrain = (modifiers: Modifiers): boolean => modifiers.shift;

/** Alt on a corner handle of a resize scales what is inside the boxes (never in crop mode). */
export const scaleContents = (modifiers: Modifiers): boolean => modifiers.alt;

/** Alt with the primary button: a press cycles the selection through the items under the pointer. */
export const cyclesSelection = (modifiers: Modifiers, button: number): boolean => modifiers.alt && button === 0;

/** Shift: a press on an item adds it to the selection or takes it out. */
export const togglesSelection = (modifiers: Modifiers): boolean => modifiers.shift;
