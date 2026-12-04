import { useMemo } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';

import { useEscapeStack } from './useEscapeStack';
import { useOutsidePress } from './useOutsidePress';

const FOCUSABLE = 'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]';

function isTabbable(element: HTMLElement) {
  return (
    element.tabIndex >= 0 &&
    !element.matches(':disabled') &&
    (typeof element.checkVisibility !== 'function' || element.checkVisibility())
  );
}

function tabStops(root: ParentNode, selector: string) {
  return [...root.querySelectorAll<HTMLElement>(selector)].filter(isTabbable);
}

/** The first of `stops` after `from` in the order of the page, or the last before it. */
function stopBeyond(stops: HTMLElement[], from: Element, backward: boolean) {
  const side = backward ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  const beyond = stops.filter((stop) => !stop.contains(from) && (from.compareDocumentPosition(stop) & side) !== 0);
  return backward ? beyond.at(-1) : beyond[0];
}

interface PopoverOptions {
  isOpen: boolean;
  /** Closes the popover, without moving the focus. */
  close: () => void;
  triggerRef: RefObject<HTMLElement | null>;
  /** What the popover hangs from, when more than its trigger: the whole font control. */
  anchorRef?: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLElement | null>;
  /** Elements of the popover drawn apart from its panel: the font menu's weight submenu. */
  alsoInside?: RefObject<HTMLElement | null>;
  /** A disabled colour picker takes no Escape; it still closes on a press outside. */
  disabled?: boolean;
  /** Runs before Escape closes the popover: the hex box puts its draft back. */
  beforeEscape?: () => void;
  /** Escape gives the focus back to the trigger only when it was inside: the colour panel. */
  focusesTriggerOnlyFromInside?: boolean;
  /** The panel's Tab stops, when not every tabbable element in it: the font menu skips its stars. */
  stops?: string;
}

/**
 * One popover: a trigger, and a panel inside which counts every popover
 * opened from it. A press outside, or the focus moving outside, closes it
 * (`useOutsidePress`); Escape closes the innermost one the keyboard is in
 * (`useEscapeStack`). In the order of Tab the panel comes right after its
 * trigger: Tab on the open trigger enters it, Tab on its last stop closes it
 * and goes on to what follows the trigger, and Shift+Tab on its first stop
 * closes it and goes back to the trigger.
 */
export function usePopover({
  isOpen,
  close,
  triggerRef,
  anchorRef,
  panelRef,
  alsoInside,
  disabled = false,
  beforeEscape,
  focusesTriggerOnlyFromInside,
  stops = FOCUSABLE,
}: PopoverOptions) {
  const parts = useMemo(
    () => ({ anchorRef: anchorRef ?? triggerRef, panelRef, alsoInside: alsoInside ? [alsoInside] : [] }),
    [anchorRef, triggerRef, panelRef, alsoInside],
  );
  useOutsidePress(parts, isOpen, close);
  useEscapeStack(isOpen && !disabled, {
    parts,
    triggerRef,
    focusesTriggerOnlyFromInside,
    beforeClose: beforeEscape,
    close,
  });

  /** Tab on the open trigger goes to the panel's first stop. */
  function handleTriggerKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    const panel = panelRef.current;
    if (event.key !== 'Tab' || event.shiftKey || !isOpen || !panel) {
      return;
    }
    const first = tabStops(panel, stops)[0];
    if (first) {
      event.preventDefault();
      first.focus();
    }
  }

  /** Tab inside the panel walks its stops; past either end it closes the panel. */
  function handlePanelKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    const panel = panelRef.current;
    const trigger = triggerRef.current;
    if (event.key !== 'Tab' || event.defaultPrevented || !panel || !trigger || !(event.target instanceof Element)) {
      return;
    }
    event.preventDefault();
    const next = stopBeyond(tabStops(panel, stops), event.target, event.shiftKey);
    if (next) {
      next.focus();
      return;
    }
    close();
    const after = stopBeyond(
      tabStops(document.body, FOCUSABLE).filter((element) => !panel.contains(element) && !trigger.contains(element)),
      trigger,
      false,
    );
    (event.shiftKey ? trigger : after)?.focus();
  }

  /** Closes the popover and gives the focus back to its trigger: a choice made from the keyboard. */
  function closeToTrigger() {
    triggerRef.current?.focus();
    close();
  }

  return { closeToTrigger, handlePanelKeyDown, handleTriggerKeyDown };
}
