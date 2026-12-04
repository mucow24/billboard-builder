import { useLayoutEffect } from 'react';
import type {
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  RefObject,
} from 'react';

/**
 * The menu's Tab stops, in the order of the page: the section headers, the
 * import commands, and the one list the keyboard is in. Stars are not.
 */
const TAB_STOPS = 'button:not([tabindex="-1"]), [role="listbox"][tabindex="0"]';

export type TabOutDirection = 'forward' | 'backward';

interface FontMenuFocusOptions {
  /** The font control: the focus going there (a click on the trigger) is not the focus leaving. */
  anchorRef: RefObject<HTMLElement | null>;
  popoverRef: RefObject<HTMLElement | null>;
  scrollerRef: RefObject<HTMLElement | null>;
  submenuRef: RefObject<HTMLElement | null>;
  /** The list of the section the active row is in; null when no row is active. */
  activeListId: string | null;
  onClose: (restoreFocus: boolean) => void;
  /** Tab past the first or the last of the menu's Tab stops. */
  onTabOut: (direction: TabOutDirection) => void;
}

/**
 * Where the focus goes in the open menu. Each section's rows are a list of
 * their own, outside which sit its header and the import commands, all of
 * them Tab stops. The arrow keys walk the rows of every section, and the
 * focus follows them from one section's list to the next. Tab past either
 * end leaves the menu, and the menu closes when the focus has gone.
 */
export function useFontMenuFocus({
  anchorRef,
  popoverRef,
  scrollerRef,
  submenuRef,
  activeListId,
  onClose,
  onTabOut,
}: FontMenuFocusOptions) {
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

  /** Tab on the first or the last Tab stop leaves the menu; the others are the browser's. */
  function handleTab(event: ReactKeyboardEvent<HTMLElement>) {
    const popover = popoverRef.current;
    const target = event.target;
    if (!popover || !(target instanceof Element)) {
      return;
    }
    const beyond = event.shiftKey
      ? Node.DOCUMENT_POSITION_PRECEDING
      : Node.DOCUMENT_POSITION_FOLLOWING;
    const isLastStop = ![...popover.querySelectorAll(TAB_STOPS)].some(
      (stop) => stop !== target && (target.compareDocumentPosition(stop) & beyond) !== 0,
    );
    if (isLastStop) {
      event.preventDefault();
      onTabOut(event.shiftKey ? 'backward' : 'forward');
    }
  }

  /**
   * The focus went to something outside the menu, its submenu and the font
   * control. Focus that goes nowhere (the window losing it) leaves the menu open.
   */
  function handleBlur(event: ReactFocusEvent<HTMLElement>) {
    const next = event.relatedTarget;
    if (
      next instanceof Node &&
      ![anchorRef, popoverRef, submenuRef].some((ref) => ref.current?.contains(next))
    ) {
      onClose(false);
    }
  }

  /**
   * A press in the menu leaves the focus where it is, but for a press on a
   * row, which gives it to the row's list, and on an import command, which
   * takes it. Headers and stars must not take the focus, and the keys, from
   * the list; the menu's edge or a section's empty text would drop it.
   */
  function handleMouseDown(event: ReactMouseEvent<HTMLElement>) {
    const target = event.target;
    // The scrollbar's press lands on the scrolling list itself.
    if (!(target instanceof Element) || target === scrollerRef.current) {
      return;
    }
    if (target.closest('.font-family-picker-import')) {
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

  return { handleBlur, handleMouseDown, handleTab, moveFocusOutOfSection };
}
