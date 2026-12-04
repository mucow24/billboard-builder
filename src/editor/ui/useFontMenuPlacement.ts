import { useEffect, useLayoutEffect } from 'react';
import type { RefObject } from 'react';

import { placeFontMenu } from './fontMenuPlacement';

interface FontMenuPlacementOptions {
  /** The font control the menu hangs from. A press on it is not a press outside the menu. */
  anchorRef: RefObject<HTMLElement | null>;
  /** The menu, drawn on the page itself. */
  popoverRef: RefObject<HTMLElement | null>;
  /** The menu's scrolling list. */
  scrollerRef: RefObject<HTMLElement | null>;
  /** The submenu, when one is open: neither a press nor a scroll in it is outside the menu. */
  submenuRef: RefObject<HTMLElement | null>;
  /** The element that takes the focus when the menu opens; else the menu's first list, or its first header. */
  focusId: string | null;
  /** The row brought into view when the menu opens. */
  scrollToId: string | null;
  /** Closes the menu, here without giving the focus back: on a press outside the control, the menu and the submenu. */
  onClose: (restoreFocus: boolean) => void;
}

/**
 * Places the open menu and keeps it in place. The menu is wider than the
 * properties panel, which clips what sticks out of it, so it is drawn on the
 * page itself and placed by hand (see `placeFontMenu`); it follows the control
 * when the panel scrolls or the window is resized. Closes it on a press
 * outside.
 */
export function useFontMenuPlacement({
  anchorRef,
  popoverRef,
  scrollerRef,
  submenuRef,
  focusId,
  scrollToId,
  onClose,
}: FontMenuPlacementOptions) {
  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      if (
        !(event.target instanceof Node) ||
        anchorRef.current?.contains(event.target) ||
        popoverRef.current?.contains(event.target) ||
        submenuRef.current?.contains(event.target)
      ) {
        return;
      }
      onClose(false);
    }

    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => document.removeEventListener('pointerdown', handlePointerDown, true);
  }, [anchorRef, popoverRef, submenuRef, onClose]);

  useLayoutEffect(() => {
    function placePopover() {
      const anchor = anchorRef.current;
      const popover = popoverRef.current;
      if (!anchor || !popover) {
        return;
      }
      const { left, top, width, listRoom } = placeFontMenu(
        anchor.getBoundingClientRect(),
        popover.offsetHeight - (scrollerRef.current?.offsetHeight ?? 0),
        { width: window.innerWidth, height: window.innerHeight },
      );
      popover.style.width = `${width}px`;
      popover.style.left = `${left}px`;
      popover.style.top = `${top}px`;
      popover.style.setProperty('--font-menu-list-room', `${listRoom}px`);
    }

    function handleScrollOutside(event: Event) {
      if (
        event.target instanceof Node &&
        (popoverRef.current?.contains(event.target) || submenuRef.current?.contains(event.target))
      ) {
        return;
      }
      placePopover();
    }

    placePopover();
    // With the menu in place, and before it is first painted: the keys go to
    // the list, and the row of the selected font is brought into view.
    const popover = popoverRef.current;
    const focusTarget =
      (focusId ? document.getElementById(focusId) : null) ??
      popover?.querySelector<HTMLElement>('[role="listbox"]') ??
      popover?.querySelector<HTMLElement>('button');
    focusTarget?.focus({ preventScroll: true });
    if (scrollToId) {
      document.getElementById(scrollToId)?.scrollIntoView({ block: 'nearest' });
    }
    window.addEventListener('resize', placePopover);
    window.addEventListener('scroll', handleScrollOutside, true);
    return () => {
      window.removeEventListener('resize', placePopover);
      window.removeEventListener('scroll', handleScrollOutside, true);
    };
  }, [anchorRef, popoverRef, scrollerRef, submenuRef, focusId, scrollToId]);
}
