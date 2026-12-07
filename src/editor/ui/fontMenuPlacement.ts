/**
 * Where the font menu and its submenu go on the page. Both are drawn on the
 * page itself, outside the properties panel and the scrolling list that would
 * clip them, so they are placed by hand from the boxes of what they hang from.
 *
 * Pure: the caller measures the boxes and writes the result onto the elements.
 */

/** How wide the menu is, in widths of the font control it hangs from. */
export const MENU_WIDTH_RATIO = 2.25;
/** The least distance kept between the menu and the edge of the window. */
export const MENU_WINDOW_MARGIN = 8;
/**
 * The height of list below the font control under which the menu opens above
 * it instead, where there is more room.
 */
export const MENU_MIN_LIST_HEIGHT = 160;
/** The least distance kept between a submenu and the edge of the window. */
export const SUBMENU_WINDOW_MARGIN = 8;
/** The gap between a submenu and the menu it belongs to. */
export const SUBMENU_GAP = 2;

/** The parts of a DOMRect these functions read. */
export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

export interface WindowSize {
  width: number;
  height: number;
}

export interface FontMenuPlace {
  left: number;
  /** Where the menu's top edge goes, when it opens downward; else null. */
  top: number | null;
  /** How far the menu's bottom edge is above the window's, when it opens upward; else null. */
  bottom: number | null;
  width: number;
  /** The height the scrolling list may take. */
  listRoom: number;
}

/**
 * The menu goes under the font control, its right edge on the control's, and
 * is no taller than the window has room for. Where that leaves its list less
 * than `MENU_MIN_LIST_HEIGHT` and there is more room above the control, it
 * opens upward instead, its bottom edge on the control's top. Either way the
 * list shrinks to the room on its side, so the menu never leaves the window.
 *
 * @param control The box of the font control.
 * @param chromeHeight How much taller the menu is than its scrolling list.
 */
export function placeFontMenu(control: Box, chromeHeight: number, view: WindowSize): FontMenuPlace {
  const width = Math.min(control.width * MENU_WIDTH_RATIO, view.width - 2 * MENU_WINDOW_MARGIN);
  const left = Math.max(MENU_WINDOW_MARGIN, control.right - width);
  // The menu overlaps the control's edge by a pixel, as one piece with it.
  const top = control.bottom - 1;
  const bottomEdge = control.top + 1;
  const roomBelow = view.height - top - chromeHeight - MENU_WINDOW_MARGIN;
  const roomAbove = bottomEdge - chromeHeight - MENU_WINDOW_MARGIN;
  if (roomBelow < MENU_MIN_LIST_HEIGHT && roomAbove > roomBelow) {
    return { left, top: null, bottom: view.height - bottomEdge, width, listRoom: Math.max(0, roomAbove) };
  }
  return { left, top, bottom: null, width, listRoom: Math.max(0, roomBelow) };
}

export interface FontSubmenuBoxes {
  /** The family's row. */
  row: Box;
  /** The scrolling list the row is in. */
  list: Box;
  /** The menu, border included. */
  menu: Box;
  /** The submenu's own size. */
  submenu: Pick<Box, 'width' | 'height'>;
}

/**
 * The submenu goes to the left of the menu, level with its row as far as the
 * list's edges allow, and inside the window.
 */
export function placeFontSubmenu(
  { row, list, menu, submenu }: FontSubmenuBoxes,
  view: WindowSize,
): { left: number; top: number } {
  const lowestTop = view.height - submenu.height - SUBMENU_WINDOW_MARGIN;
  return {
    left: Math.max(SUBMENU_WINDOW_MARGIN, menu.left - SUBMENU_GAP - submenu.width),
    top: Math.max(
      SUBMENU_WINDOW_MARGIN,
      Math.min(Math.max(row.top, list.top), list.bottom, lowestTop),
    ),
  };
}
