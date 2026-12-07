import { useLayoutEffect, useRef } from 'react';
import type { MouseEvent as ReactMouseEvent, RefObject } from 'react';

import { useEscapeStack } from './popover/useEscapeStack';

/**
 * The menu's Tab stops, in the order of the page: the filter field, the
 * section headers, the import commands, and the one list the keyboard is in. Stars are not. Tab
 * past either end leaves the menu (`usePopover`): backwards to the trigger,
 * forwards to Next font.
 */
export const FONT_MENU_TAB_STOPS = 'input, button:not([tabindex="-1"]), [role="listbox"][tabindex="0"]';

interface FontMenuFocusOptions {
  popoverRef: RefObject<HTMLElement | null>;
  scrollerRef: RefObject<HTMLElement | null>;
  /** The list of the section the active row is in; null when no row is active. */
  activeListId: string | null;
}

/**
 * Where the focus goes in the open menu. Each section's rows are a list of
 * their own, outside which sit its header and the import commands, all of
 * them Tab stops. The arrow keys walk the rows of every section, and the
 * focus follows them from one section's list to the next.
 */
export function useFontMenuFocus({ popoverRef, scrollerRef, activeListId }: FontMenuFocusOptions) {
  // Only while a list has the focus: a header or an import command the
  // keyboard is on keeps it when the pointer opens a submenu elsewhere.
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (
      activeListId === null ||
      !(focused instanceof HTMLElement) ||
      focused.id === activeListId ||
      focused.getAttribute('role') !== 'listbox' ||
      !popoverRef.current?.contains(focused)
    ) {
      return;
    }
    document.getElementById(activeListId)?.focus({ preventScroll: true });
  }, [activeListId, popoverRef]);

  /**
   * A press in the menu leaves the focus where it is, but for a press on a
   * row, which gives it to the row's list, and on an import command or the
   * filter field, which take it. Headers and stars must not take the focus, and the keys, from
   * the list; the menu's edge or a section's empty text would drop it.
   */
  function handleMouseDown(event: ReactMouseEvent<HTMLElement>) {
    const target = event.target;
    // The scrollbar's press lands on the scrolling list itself.
    if (!(target instanceof Element) || target === scrollerRef.current) {
      return;
    }
    if (target.closest('.font-family-picker-import, .font-menu-filter')) {
      return;
    }
    // A star is no button, but its press, like a header's, keeps the focus.
    if (target.closest('button, [data-favorite-toggle]') || !target.closest('[role="listbox"]')) {
      event.preventDefault();
    }
  }

  /** Before a section closes, a focus inside it moves to its header, so that it is not dropped. */
  function moveFocusOutOfSection(headerId: string, bodyId: string) {
    if (document.getElementById(bodyId)?.contains(document.activeElement)) {
      document.getElementById(headerId)?.focus({ preventScroll: true });
    }
  }

  return { handleMouseDown, moveFocusOutOfSection };
}

interface WeightsEscapeOptions {
  popoverRef: RefObject<HTMLElement | null>;
  submenuRef: RefObject<HTMLElement | null>;
  filterRef: RefObject<HTMLElement | null>;
  close: () => void;
}

/**
 * The weight submenu takes Escape of its own while the list, which drives it,
 * or the filter field, which drives the list, has the focus: it closes, and
 * the focus stays where it was. With the focus on a header or an import
 * command, Escape closes the whole menu.
 */
export function useWeightsEscape(open: boolean, { popoverRef, submenuRef, filterRef, close }: WeightsEscapeOptions) {
  useEscapeStack(open, {
    parts: { anchorRef: popoverRef, panelRef: submenuRef },
    triggerRef: popoverRef,
    keyboardIn: () => {
      const focused = document.activeElement;
      if (focused !== null && focused === filterRef.current) return true;
      return focused?.getAttribute('role') === 'listbox' && Boolean(popoverRef.current?.contains(focused));
    },
    keepsFocus: true,
    close,
  });
}

/**
 * Scrolls a row into view once `drawn` has changed and been drawn: a row that
 * the change brings back into the list is not in the document before that.
 */
export function useScrollAfterDraw(drawn: unknown) {
  const pending = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (pending.current) {
      document.getElementById(pending.current)?.scrollIntoView({ block: 'nearest' });
      pending.current = null;
    }
  }, [drawn]);
  return (domId: string | null) => {
    pending.current = domId;
  };
}
