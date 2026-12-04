import { describe, expect, it } from 'vitest';

import { placeFontMenu, placeFontSubmenu } from './fontMenuPlacement';
import type { Box } from './fontMenuPlacement';

function box(left: number, top: number, width: number, height: number): Box {
  return { left, top, width, height, right: left + width, bottom: top + height };
}

const WINDOW = { width: 1200, height: 800 };

describe('placeFontMenu', () => {
  it.each([
    [
      'hangs under the control, right edges together, 2.25 times as wide',
      box(900, 100, 200, 30), 40, WINDOW,
      { left: 650, top: 129, width: 450, listRoom: 800 - 129 - 40 - 8 },
    ],
    [
      'keeps its left edge in the window',
      box(100, 100, 200, 30), 40, WINDOW,
      { left: 8, top: 129, width: 450, listRoom: 623 },
    ],
    [
      'is no wider than the window allows',
      box(100, 100, 200, 30), 40, { width: 400, height: 800 },
      { left: 8, top: 129, width: 384, listRoom: 623 },
    ],
    [
      'gives the list at least 160 px, however low the control is',
      box(900, 700, 200, 30), 40, WINDOW,
      { left: 650, top: 729, width: 450, listRoom: 160 },
    ],
  ])('%s', (_, control, chromeHeight, view, place) => {
    expect(placeFontMenu(control, chromeHeight, view)).toEqual(place);
  });
});

describe('placeFontSubmenu', () => {
  const list = box(600, 140, 450, 400);
  const menu = box(597, 130, 456, 420);
  const submenu = { width: 180, height: 120 };

  it.each([
    ['sits left of the menu, level with its row', box(600, 300, 450, 24), WINDOW, { left: 415, top: 300 }],
    ['comes no higher than the top of the list', box(600, 120, 450, 24), WINDOW, { left: 415, top: 140 }],
    ['comes no lower than the bottom of the list', box(600, 600, 450, 24), WINDOW, { left: 415, top: 540 }],
    ['stays inside the bottom of the window', box(600, 500, 450, 24), { width: 1200, height: 560 }, { left: 415, top: 432 }],
    ['stays inside the left of the window', box(600, 300, 450, 24), WINDOW, { left: 8, top: 300 }, box(100, 130, 456, 420)],
    ['stays inside the top of the window', box(600, -40, 450, 24), WINDOW, { left: 415, top: 8 }, menu, box(600, -50, 450, 400)],
  ])('%s', (_, row, view, place, menuBox = menu, listBox = list) => {
    expect(placeFontSubmenu({ row, list: listBox, menu: menuBox, submenu }, view)).toEqual(place);
  });
});
