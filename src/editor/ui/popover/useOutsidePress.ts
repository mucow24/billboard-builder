import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

/** The elements of a popover. */
export interface PopoverParts {
  /** What the popover hangs from: its trigger, or the whole control (the font picker). */
  anchorRef: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLElement | null>;
  /** Elements of the popover drawn apart from its panel: the font menu's weight submenu. */
  alsoInside?: readonly RefObject<HTMLElement | null>[];
}

interface OpenPopover {
  parts: PopoverParts;
  close: () => void;
}

/** The open popovers, in the order they opened. */
const openPopovers = new Set<OpenPopover>();
let lastPressTarget: Node | null = null;

function ownElements(parts: PopoverParts) {
  return [parts.anchorRef, parts.panelRef, ...(parts.alsoInside ?? [])].map((ref) => ref.current);
}

function ownContains(parts: PopoverParts, node: Node) {
  return ownElements(parts).some((element) => element?.contains(node));
}

/**
 * Whether `node` is inside a popover: in its anchor, its panel, or any open
 * popover whose anchor is inside those, wherever that one is drawn.
 */
export function isInsidePopover(parts: PopoverParts, node: Node, seen = new Set<PopoverParts>()): boolean {
  if (ownContains(parts, node)) {
    return true;
  }
  seen.add(parts);
  return [...openPopovers].some(({ parts: other }) => {
    const anchor = other.anchorRef.current;
    return !seen.has(other) && anchor !== null && ownContains(parts, anchor) && isInsidePopover(other, node, seen);
  });
}

/** Where the last press on the page landed: Escape with the focus on the body goes to the popover pressed in. */
export function lastPressed(): Node | null {
  return lastPressTarget;
}

function closeOutside(node: Node) {
  for (const popover of [...openPopovers]) {
    if (!isInsidePopover(popover.parts, node)) {
      popover.close();
    }
  }
}

function handlePointerDown(event: PointerEvent) {
  lastPressTarget = event.target instanceof Node ? event.target : null;
  if (lastPressTarget) {
    closeOutside(lastPressTarget);
  }
}

/** Focus that goes nowhere (the window losing it, a press on something unfocusable) fires no focusin. */
function handleFocusIn(event: FocusEvent) {
  if (event.target instanceof Node && event.target !== document.body) {
    closeOutside(event.target);
  }
}

/**
 * Closes the popover, without moving the focus, when a press lands outside it
 * or the focus moves to an element outside it. One capture-phase pointerdown
 * and one focusin serve every open popover; the press still reaches its target.
 * `parts` must keep its identity while the popover is open.
 */
export function useOutsidePress(parts: PopoverParts, isOpen: boolean, close: () => void) {
  const closeRef = useRef(close);
  useLayoutEffect(() => {
    closeRef.current = close;
  });

  useLayoutEffect(() => {
    if (!isOpen) {
      return;
    }
    const popover: OpenPopover = { parts, close: () => closeRef.current() };
    if (openPopovers.size === 0) {
      document.addEventListener('pointerdown', handlePointerDown, true);
      document.addEventListener('focusin', handleFocusIn, true);
    }
    openPopovers.add(popover);
    return () => {
      openPopovers.delete(popover);
      if (openPopovers.size === 0) {
        document.removeEventListener('pointerdown', handlePointerDown, true);
        document.removeEventListener('focusin', handleFocusIn, true);
        lastPressTarget = null;
      }
    };
  }, [isOpen, parts]);
}
