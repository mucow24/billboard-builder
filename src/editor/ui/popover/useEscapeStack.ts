import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

import { setEscapeStackOpen } from '../../input/escapeStackOpen';
import { isInsidePopover, lastPressed } from './useOutsidePress';
import type { PopoverParts } from './useOutsidePress';

export interface EscapeEntry {
  parts: PopoverParts;
  /** Where the focus goes back to. */
  triggerRef: RefObject<HTMLElement | null>;
  /**
   * The colour panel gives the focus back only when it was inside: after a
   * press on the wheel the focus is on the body, and stays there. Every other
   * popover gives it back wherever it was.
   */
  focusesTriggerOnlyFromInside?: boolean;
  /**
   * Whether the keyboard is in the popover, for one whose focus stays
   * elsewhere: the weight submenu, which the font list drives. Without it, the
   * keyboard is in a popover while the focus is inside it or on its trigger.
   */
  keyboardIn?: () => boolean;
  /** The weight submenu leaves the focus on the list. */
  keepsFocus?: boolean;
  /** Runs before the popover closes: the hex box puts its draft back. */
  beforeClose?: () => void;
  close: () => void;
}

/** The popovers that take Escape, in the order they opened. */
const stack: RefObject<EscapeEntry>[] = [];

function focusIsIn(entry: EscapeEntry, focused: Element | null) {
  return focused !== null && focused !== document.body && isInsidePopover(entry.parts, focused);
}

/**
 * The innermost popover the keyboard is in. With the focus on the body (after
 * a press on the colour wheel, say), the innermost one last pressed in. Else
 * the first one open: a flyout opened by hover, with the focus elsewhere in
 * its menu, is not one the keyboard is in, and the menu closes whole.
 */
function pickEntry(): EscapeEntry | undefined {
  const entries = stack.map((ref) => ref.current);
  const innermost = [...entries].reverse();
  const focused = document.activeElement;
  if (focused && focused !== document.body) {
    return innermost.find((entry) => (entry.keyboardIn ? entry.keyboardIn() : focusIsIn(entry, focused))) ?? entries[0];
  }
  const press = lastPressed();
  return (press && innermost.find((entry) => !entry.keyboardIn && isInsidePopover(entry.parts, press))) || entries[0];
}

function handleKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) {
    return;
  }
  const entry = pickEntry();
  if (!entry) {
    return;
  }
  // Taken, so the canvas shortcuts and the handlers inside the popover leave it alone.
  event.preventDefault();
  entry.beforeClose?.();
  if (!entry.keepsFocus && (!entry.focusesTriggerOnlyFromInside || focusIsIn(entry, document.activeElement))) {
    entry.triggerRef.current?.focus();
  }
  entry.close();
}

/**
 * Puts a popover on the Escape stack while `active`. One capture-phase
 * keydown serves them all: Escape closes the innermost popover the keyboard
 * is in, and gives the focus back to its trigger (the colour panel: only when
 * the focus was inside it).
 */
export function useEscapeStack(active: boolean, entry: EscapeEntry) {
  const entryRef = useRef(entry);
  useLayoutEffect(() => {
    entryRef.current = entry;
  });

  useLayoutEffect(() => {
    if (!active) {
      return;
    }
    if (stack.length === 0) {
      document.addEventListener('keydown', handleKeyDown, true);
    }
    stack.push(entryRef);
    // Crop mode leaves Escape alone while the stack holds anything (input/escapeStackOpen.ts).
    setEscapeStackOpen(true);
    return () => {
      stack.splice(stack.indexOf(entryRef), 1);
      setEscapeStackOpen(stack.length > 0);
      if (stack.length === 0) {
        document.removeEventListener('keydown', handleKeyDown, true);
      }
    };
  }, [active]);
}
