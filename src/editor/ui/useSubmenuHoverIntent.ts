import { useEffect, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

/**
 * How long the pointer may be off a family's row, on its way to the submenu or
 * across other rows, before the submenu closes or follows it.
 */
const SUBMENU_SWITCH_DELAY_MS = 200;

/**
 * Whether a row is no longer at `top`, where it was when the pointer came onto
 * it or its submenu opened: the list has scrolled under the pointer, and a
 * submenu must not open, or stay open, for a row that moved away.
 */
function rowHasMoved(rowElement: Element, top: number) {
  return Math.abs(rowElement.getBoundingClientRect().top - top) > 0.5;
}

interface SubmenuHoverIntentOptions {
  /** The row whose submenu is open, or null. */
  openRowKey: string | null;
  /** The DOM id of that row, to see whether it has scrolled away. */
  openRowDomId: string | null;
  /** Opens the submenu of the row called `rowKey` if it is a family; else closes the open one. */
  followRow: (rowKey: string | null) => void;
  /** Closes the open submenu, and leaves one waiting to open as it is. */
  closeSubmenu: () => void;
}

/**
 * Which family's submenu the pointer wants. A family's submenu opens at once;
 * while another submenu is open the menu waits a moment first, so that the
 * pointer can cross rows on its way into that submenu. Rows that scroll under
 * a resting pointer open nothing, and a submenu closes when its row scrolls
 * away.
 */
export function useSubmenuHoverIntent({
  openRowKey,
  openRowDomId,
  followRow,
  closeSubmenu,
}: SubmenuHoverIntentOptions) {
  const switchTimerRef = useRef<number | null>(null);
  // Where the pointer last was, the row it was on, and whether the menu has
  // scrolled since: see `handleListPointerMove`.
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const hoveredRowKeyRef = useRef<string | null>(null);
  const scrolledSincePointerMoveRef = useRef(false);
  // Where the row of the open submenu was when the submenu was placed beside it.
  const openRowTopRef = useRef(0);

  useEffect(
    () => () => {
      if (switchTimerRef.current !== null) {
        window.clearTimeout(switchTimerRef.current);
      }
    },
    [],
  );

  function clearSwitchTimer() {
    if (switchTimerRef.current !== null) {
      window.clearTimeout(switchTimerRef.current);
      switchTimerRef.current = null;
    }
  }

  /** Closes the submenu unless the pointer comes back to it, or to its row, in a moment. */
  function closeSubmenuSoon() {
    clearSwitchTimer();
    if (openRowKey !== null) {
      switchTimerRef.current = window.setTimeout(() => {
        switchTimerRef.current = null;
        closeSubmenu();
      }, SUBMENU_SWITCH_DELAY_MS);
    }
  }

  /**
   * The pointer came onto a row, or left the rows (`null`: a header, say). If
   * the row has scrolled away by the time the submenu would open, the pointer
   * is no longer on it, and its submenu stays shut.
   */
  function handleRowHover(rowKey: string | null, rowElement: Element | null) {
    if (rowKey !== null && rowKey === openRowKey) {
      clearSwitchTimer();
      return;
    }
    const rowTop = rowElement?.getBoundingClientRect().top;
    const follow = () => {
      switchTimerRef.current = null;
      const rowIsInPlace =
        !rowElement || rowTop === undefined || !rowHasMoved(rowElement, rowTop);
      followRow(rowIsInPlace ? rowKey : null);
    };
    clearSwitchTimer();
    if (openRowKey === null) {
      follow();
    } else {
      switchTimerRef.current = window.setTimeout(follow, SUBMENU_SWITCH_DELAY_MS);
    }
  }

  /**
   * One handler for the whole list finds the row the pointer is on, so the
   * rows need none of their own.
   *
   * A pointer that has not moved is ignored after a scroll: the browser
   * reports the rows that scroll past under a resting pointer as if it had
   * moved onto each, and every family among them would open its submenu.
   */
  function handleListPointerMove(event: ReactPointerEvent<HTMLElement>) {
    const last = pointerRef.current;
    const moved = !last || last.x !== event.clientX || last.y !== event.clientY;
    pointerRef.current = { x: event.clientX, y: event.clientY };
    if (!moved && scrolledSincePointerMoveRef.current) {
      return;
    }
    scrolledSincePointerMoveRef.current = false;

    const rowElement =
      event.target instanceof Element ? event.target.closest('[data-row-key]') : null;
    const rowKey = rowElement?.getAttribute('data-row-key') ?? null;
    if (rowKey === hoveredRowKeyRef.current) {
      return;
    }
    hoveredRowKeyRef.current = rowKey;
    handleRowHover(rowKey, rowElement);
  }

  function handleScroll() {
    scrolledSincePointerMoveRef.current = true;
    // Whatever row the pointer is on next, it has to be looked at afresh.
    hoveredRowKeyRef.current = null;
    // The submenu belongs beside its row: it goes when the row moves away. The
    // row is looked at, because a scroll is reported a moment after it happens:
    // one that brought the row into view may be reported after a click on the
    // row has opened the submenu.
    const openRowElement = openRowDomId ? document.getElementById(openRowDomId) : null;
    if (openRowElement && rowHasMoved(openRowElement, openRowTopRef.current)) {
      // Only this submenu: one waiting to open for the row the pointer has moved to still does.
      closeSubmenu();
    }
  }

  function handleMenuPointerLeave() {
    hoveredRowKeyRef.current = null;
    closeSubmenuSoon();
  }

  return {
    clearSwitchTimer,
    closeSubmenuSoon,
    handleListPointerMove,
    handleMenuPointerLeave,
    handleScroll,
    openRowTopRef,
  };
}
