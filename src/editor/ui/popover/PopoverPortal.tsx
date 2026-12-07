import { useLayoutEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';

interface PopoverPortalProps {
  /** The panel, which carries `data-editor-interactive` when it is drawn on the body. */
  children: ReactNode;
  panelRef: RefObject<HTMLElement | null>;
  /**
   * Puts the panel in place: before it is first painted, when the window is
   * resized, and when something outside it scrolls.
   */
  place: (panel: HTMLElement) => void;
  /** Placed again when this changes: the row a weight submenu belongs to, and a count that goes up when that row moved. */
  placeKey?: string;
  /** Elements whose scrolling does not move what the panel hangs from: the font menu, for its submenu. */
  scrollsWithin?: readonly RefObject<HTMLElement | null>[];
  /** Draws the panel where it is in the page, for CSS to place, instead of on the body. */
  inPlace?: boolean;
}

/** A popover's panel, drawn on the page body (or in place) and kept in place by `place`. */
export function PopoverPortal({
  children,
  panelRef,
  place,
  placeKey,
  scrollsWithin = [],
  inPlace = false,
}: PopoverPortalProps) {
  const placeRef = useRef(place);
  const scrollsWithinRef = useRef(scrollsWithin);
  useLayoutEffect(() => {
    placeRef.current = place;
    scrollsWithinRef.current = scrollsWithin;
  });

  useLayoutEffect(() => {
    function placePanel() {
      const panel = panelRef.current;
      if (panel) {
        placeRef.current(panel);
      }
    }

    function handleScroll(event: Event) {
      const target = event.target;
      if (
        target instanceof Node &&
        [panelRef, ...scrollsWithinRef.current].some((ref) => ref.current?.contains(target))
      ) {
        return;
      }
      placePanel();
    }

    placePanel();
    window.addEventListener('resize', placePanel);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('resize', placePanel);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [panelRef, placeKey]);

  return inPlace ? children : createPortal(children, document.body);
}
