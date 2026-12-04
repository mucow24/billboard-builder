import { useLayoutEffect } from 'react';
import type { RefObject } from 'react';

/**
 * A row is drawn in its own font once it is in view, or within this distance
 * of it, so that it is ready before it is scrolled to.
 */
const FONT_PREVIEW_MARGIN = 400;

/**
 * Draws the rows in or near view in their own fonts.
 *
 * Laying out a line of text in a font for the first time is slow, and every
 * row has a font of its own: with all of them set at once the menu took a
 * third of a second to open. So a row starts in the font of the interface,
 * and is given its own when it comes near the part of the list in view. This
 * runs before the browser paints, so no row is seen in the wrong font.
 */
function showFontPreviewsInView(scroller: HTMLElement | null) {
  if (!scroller) {
    return;
  }
  const view = scroller.getBoundingClientRect();
  const rowsToShow = [
    ...scroller.querySelectorAll<HTMLElement>('[data-preview-font]:not([data-preview-shown])'),
  ].filter((element) => {
    const rect = element.getBoundingClientRect();
    return (
      rect.bottom >= view.top - FONT_PREVIEW_MARGIN && rect.top <= view.bottom + FONT_PREVIEW_MARGIN
    );
  });
  for (const element of rowsToShow) {
    element.style.fontFamily = element.dataset.previewFont ?? '';
    element.dataset.previewShown = 'true';
  }
}

/**
 * Shows the previews near view after every render of the menu, when rows may
 * have come into view (a section opened, a favorite added) or have just been
 * made. Returns the same for the menu to call when its list scrolls.
 */
export function useFontPreviewsInView(scrollerRef: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    showFontPreviewsInView(scrollerRef.current);
  });
  return () => showFontPreviewsInView(scrollerRef.current);
}
