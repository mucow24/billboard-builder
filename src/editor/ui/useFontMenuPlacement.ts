import { useCallback, useLayoutEffect } from 'react';
import type { RefObject } from 'react';

import { placeFontMenu } from './fontMenuPlacement';

interface FontMenuPlacementOptions {
  /** The font control the menu hangs from. */
  anchorRef: RefObject<HTMLElement | null>;
  /** The menu, drawn on the page itself. */
  popoverRef: RefObject<HTMLElement | null>;
  /** The menu's scrolling list. */
  scrollerRef: RefObject<HTMLElement | null>;
  /** The element that takes the focus when the menu opens; else the menu's first list, or its first header. */
  focusId: string | null;
  /** The row brought into view when the menu opens. */
  scrollToId: string | null;
}

/**
 * Where the open menu goes. The menu is wider than the properties panel, which
 * clips what sticks out of it, so it is drawn on the page itself and placed by
 * hand (see `placeFontMenu`): returns the `place` of its `PopoverPortal`,
 * which follows the control when the panel scrolls or the window is resized.
 * Once the menu is in place, its list takes the focus.
 */
export function useFontMenuPlacement({
  anchorRef,
  popoverRef,
  scrollerRef,
  focusId,
  scrollToId,
}: FontMenuPlacementOptions) {
  // After the portal has placed the menu (a child's layout effect runs
  // first), and before it is first painted: the keys go to the list, and the
  // row of the selected font is brought into view.
  useLayoutEffect(() => {
    const popover = popoverRef.current;
    const focusTarget =
      (focusId ? document.getElementById(focusId) : null) ??
      popover?.querySelector<HTMLElement>('[role="listbox"]') ??
      popover?.querySelector<HTMLElement>('button');
    focusTarget?.focus({ preventScroll: true });
    if (scrollToId) {
      document.getElementById(scrollToId)?.scrollIntoView({ block: 'nearest' });
    }
  }, [popoverRef, focusId, scrollToId]);

  return useCallback(
    (popover: HTMLElement) => {
      const anchor = anchorRef.current;
      if (!anchor) {
        return;
      }
      const { left, top, bottom, width, listRoom } = placeFontMenu(
        anchor.getBoundingClientRect(),
        // Exact heights: offsetHeight rounds, and a search field of a fractional height
        // left the menu a fraction of a pixel nearer the window's edge than its margin.
        popover.getBoundingClientRect().height -
          (scrollerRef.current?.getBoundingClientRect().height ?? 0),
        { width: window.innerWidth, height: window.innerHeight },
      );
      popover.style.width = `${width}px`;
      popover.style.left = `${left}px`;
      popover.style.top = top === null ? 'auto' : `${top}px`;
      popover.style.bottom = bottom === null ? 'auto' : `${bottom}px`;
      popover.style.setProperty('--font-menu-list-room', `${listRoom}px`);
    },
    [anchorRef, scrollerRef],
  );
}
