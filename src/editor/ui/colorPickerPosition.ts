export function computePickerPosition(
  triggerRect: { top: number; bottom: number; left: number; right: number },
  panelHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): { top: number; right: number } {
  if (triggerRect.bottom + panelHeight <= viewportHeight) {
    return { top: triggerRect.bottom, right: viewportWidth - triggerRect.right };
  }
  return {
    top: Math.max(0, viewportHeight - panelHeight),
    right: viewportWidth - triggerRect.left + 4,
  };
}

/** How close to the bottom of the window a picker panel may come. */
const INLINE_PANEL_MARGIN = 8;

/**
 * How far, in pixels, to move the panel of an inline picker up so that it ends
 * inside the window. The panel opens beside its menu item, so it starts level
 * with it, and a short window cuts off whatever is below the window's edge. It
 * is moved no further than the window's top.
 */
export function computeInlinePickerShift(
  panelRect: { top: number; bottom: number },
  viewportHeight: number,
): number {
  const overflow = panelRect.bottom - (viewportHeight - INLINE_PANEL_MARGIN);
  if (overflow <= 0) {
    return 0;
  }
  const shift = Math.min(overflow, Math.max(0, panelRect.top - INLINE_PANEL_MARGIN));
  return shift === 0 ? 0 : -shift;
}
