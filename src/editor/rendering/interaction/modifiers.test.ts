import { describe, expect, it } from 'vitest';

import { modifiersOf, NO_MODIFIERS, snapOff } from './modifiers';

// Snapping off on macOS (B1, decided by Mike, 2026-12-04): Cmd there does
// what Ctrl does elsewhere. The platform is handed in by the listener, so
// both are tested here on any machine.

const metaHeld = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: true };

describe('modifiersOf', () => {
  it('reads Meta as Cmd on macOS only', () => {
    expect(modifiersOf(metaHeld, true)).toEqual({ ...NO_MODIFIERS, command: true });
    expect(modifiersOf(metaHeld, false)).toEqual(NO_MODIFIERS);
  });
});

describe('snapOff', () => {
  it('is Ctrl on every platform, and Cmd on macOS', () => {
    expect(snapOff({ ...NO_MODIFIERS, ctrl: true })).toBe(true);
    expect(snapOff({ ...NO_MODIFIERS, command: true })).toBe(true);
    expect(snapOff(modifiersOf(metaHeld, false))).toBe(false);
    expect(snapOff(NO_MODIFIERS)).toBe(false);
  });
});
