import { describe, expect, it } from 'vitest';

import { groupFontOptions } from '../fonts/fontFamilyGroups';
import { buildFontMenuSections, fontMenuEntryName } from '../fonts/fontMenuSections';
import {
  buildEntryIndexByFontIndex,
  buildMenuRows,
  filterMenuSections,
  filteredMenuRows,
  getActiveDescendantId,
  getInitialMemberIndex,
  getRowDomId,
  getSelectedFontIndex,
  menuKey,
} from './fontMenuModel';
import type { FamilyEntry, MenuKeyContext, MenuKeyResult, MenuKeyState } from './fontMenuModel';

// The flat list as the inspector builds it: Arial (0), Barlow (1), Barlow
// Black (2), Barlow Light (3), Georgia (4). Grouped: Arial, the Barlow family
// (Light, Regular, Black) and Georgia.
const FONTS = ['Arial', 'Barlow', 'Barlow Black', 'Barlow Light', 'Georgia'].map((family) => ({
  family,
  sourceName: family,
  kind: 'bundled' as const,
}));
const ENTRIES = groupFontOptions(FONTS);
const SECTIONS = buildFontMenuSections(ENTRIES, { canvasFamilies: ['Georgia'], favoriteNames: [] });
const ROWS = buildMenuRows(SECTIONS, new Set(), ENTRIES);
const BARLOW = ENTRIES[1] as FamilyEntry;

const CANVAS_GEORGIA = 'canvas|bundled-Georgia';
const ARIAL = 'all|bundled-Arial';
const FAMILY = 'all|family-Barlow';
const GEORGIA = 'all|bundled-Georgia';

const MENU: MenuKeyContext = { rows: ROWS, entries: ENTRIES, selectedFontIndex: 0, hasStars: true };

const onRow = (activeRowKey: string | null): MenuKeyState => ({
  activeRowKey,
  openRowKey: null,
  activeMemberIndex: 0,
});
const inSubmenu = (activeMemberIndex: number): MenuKeyState => ({
  activeRowKey: FAMILY,
  openRowKey: FAMILY,
  activeMemberIndex,
});

describe('the rows of the font menu', () => {
  it('lists the rows of the open sections, top to bottom, a font once in each section', () => {
    expect(ROWS.map((row) => row.key)).toEqual([CANVAS_GEORGIA, ARIAL, FAMILY, GEORGIA]);
    expect(buildMenuRows(SECTIONS, new Set(['all']), ENTRIES).map((row) => row.key)).toEqual([
      CANVAS_GEORGIA,
    ]);
  });

  it('names a font row by its font, and a family row by its place, in each section', () => {
    expect(ROWS.map((row) => getRowDomId('menu', row, ENTRIES))).toEqual([
      'menu-canvas-option-4',
      'menu-all-option-0',
      'menu-all-family-1',
      'menu-all-option-4',
    ]);
  });

  it('finds the row of "All fonts" of every font, and falls back to the first font', () => {
    expect(buildEntryIndexByFontIndex(ENTRIES)).toEqual([0, 1, 1, 1, 2]);
    expect(getSelectedFontIndex(FONTS, 'Barlow Light')).toBe(3);
    expect(getSelectedFontIndex(FONTS, 'Missing')).toBe(0);
  });

  it.each([
    ['the selected weight', 3, 0],
    ['the regular weight when the selected font is not one of them', 0, 1],
    ['the regular weight when there is no selected font', -1, 1],
  ])('opens a submenu on %s', (_, selectedFontIndex, memberIndex) => {
    expect(getInitialMemberIndex(BARLOW, selectedFontIndex)).toBe(memberIndex);
  });
});

describe('menuKey', () => {
  it.each<[string, MenuKeyState, string, MenuKeyResult | null]>([
    // Moving between the rows of every section.
    ['ArrowDown moves to the next row, across sections', onRow(CANVAS_GEORGIA), 'ArrowDown',
      { state: onRow(ARIAL), effect: { kind: 'scrollToRow', rowKey: ARIAL } }],
    ['ArrowUp moves to the row before', onRow(ARIAL), 'ArrowUp',
      { state: onRow(CANVAS_GEORGIA), effect: { kind: 'scrollToRow', rowKey: CANVAS_GEORGIA } }],
    ['ArrowUp stays on the first row', onRow(CANVAS_GEORGIA), 'ArrowUp',
      { state: onRow(CANVAS_GEORGIA), effect: { kind: 'scrollToRow', rowKey: CANVAS_GEORGIA } }],
    ['ArrowDown stays on the last row', onRow(GEORGIA), 'ArrowDown',
      { state: onRow(GEORGIA), effect: { kind: 'scrollToRow', rowKey: GEORGIA } }],
    ['ArrowDown with no row active goes to the first', onRow(null), 'ArrowDown',
      { state: onRow(CANVAS_GEORGIA), effect: { kind: 'scrollToRow', rowKey: CANVAS_GEORGIA } }],
    ['Home goes to the first row', onRow(GEORGIA), 'Home',
      { state: onRow(CANVAS_GEORGIA), effect: { kind: 'scrollToRow', rowKey: CANVAS_GEORGIA } }],
    ['End goes to the last row', onRow(ARIAL), 'End',
      { state: onRow(GEORGIA), effect: { kind: 'scrollToRow', rowKey: GEORGIA } }],
    // Picking a font, or opening a family.
    ['Enter picks a font', onRow(CANVAS_GEORGIA), 'Enter',
      { state: onRow(CANVAS_GEORGIA), effect: { kind: 'select', fontIndex: 4 } }],
    ['Space picks a font', onRow(ARIAL), ' ',
      { state: onRow(ARIAL), effect: { kind: 'select', fontIndex: 0 } }],
    ['Enter opens a family on its regular weight', onRow(FAMILY), 'Enter', { state: inSubmenu(1) }],
    ['Space opens a family', onRow(FAMILY), ' ', { state: inSubmenu(1) }],
    ['ArrowLeft opens a family', onRow(FAMILY), 'ArrowLeft', { state: inSubmenu(1) }],
    ['ArrowLeft on a font is not the menu\'s', onRow(ARIAL), 'ArrowLeft', null],
    ['Enter with no row active does nothing', onRow(null), 'Enter', { state: onRow(null) }],
    ['Escape closes the menu', onRow(ARIAL), 'Escape',
      { state: onRow(ARIAL), effect: { kind: 'close' } }],
    ['Tab is not the menu\'s', onRow(ARIAL), 'Tab', null],
    ['a letter is not the menu\'s', onRow(ARIAL), 'a', null],
    // Starring.
    ['* stars a font', onRow(ARIAL), '*',
      { state: onRow(ARIAL), effect: { kind: 'toggleFavorite', name: 'Arial' } }],
    ['* stars a family', onRow(FAMILY), '*',
      { state: onRow(FAMILY), effect: { kind: 'toggleFavorite', name: 'Barlow' } }],
    ['* with no row active does nothing', onRow(null), '*', { state: onRow(null) }],
    // Within a family's submenu.
    ['ArrowDown moves to the next weight', inSubmenu(1), 'ArrowDown',
      { state: inSubmenu(2), effect: { kind: 'scrollToMember', memberIndex: 2 } }],
    ['ArrowDown stays on the last weight', inSubmenu(2), 'ArrowDown',
      { state: inSubmenu(2), effect: { kind: 'scrollToMember', memberIndex: 2 } }],
    ['ArrowUp moves to the weight before', inSubmenu(1), 'ArrowUp',
      { state: inSubmenu(0), effect: { kind: 'scrollToMember', memberIndex: 0 } }],
    ['Home goes to the first weight', inSubmenu(2), 'Home',
      { state: inSubmenu(0), effect: { kind: 'scrollToMember', memberIndex: 0 } }],
    ['End goes to the last weight', inSubmenu(0), 'End',
      { state: inSubmenu(2), effect: { kind: 'scrollToMember', memberIndex: 2 } }],
    ['Enter picks the weight', inSubmenu(2), 'Enter',
      { state: inSubmenu(2), effect: { kind: 'select', fontIndex: 2 } }],
    ['Space picks the weight', inSubmenu(0), ' ',
      { state: inSubmenu(0), effect: { kind: 'select', fontIndex: 3 } }],
    ['ArrowRight leaves the submenu for its row', inSubmenu(2), 'ArrowRight',
      { state: { ...inSubmenu(2), openRowKey: null } }],
    ['Escape leaves the submenu for its row', inSubmenu(2), 'Escape',
      { state: { ...inSubmenu(2), openRowKey: null } }],
    ['ArrowLeft in the submenu does nothing', inSubmenu(1), 'ArrowLeft', { state: inSubmenu(1) }],
    ['Tab is not the submenu\'s', inSubmenu(1), 'Tab', null],
    ['* is not the submenu\'s', inSubmenu(1), '*', null],
  ])('%s', (_, state, key, result) => {
    expect(menuKey(state, key, MENU)).toEqual(result);
  });

  it('opens a family on the selected weight when it is one of them', () => {
    expect(menuKey(onRow(FAMILY), 'Enter', { ...MENU, selectedFontIndex: 3 })).toEqual({
      state: inSubmenu(0),
    });
  });

  it('moves between rows when the open row is no longer shown', () => {
    const rows = buildMenuRows(SECTIONS, new Set(['all']), ENTRIES);
    expect(menuKey(inSubmenu(1), 'ArrowUp', { ...MENU, rows })).toEqual({
      state: { ...inSubmenu(1), activeRowKey: CANVAS_GEORGIA },
      effect: { kind: 'scrollToRow', rowKey: CANVAS_GEORGIA },
    });
  });

  it('moves the keyboard on before * takes a row out of Favorites', () => {
    const favoritesOf = (names: string[]) => {
      const sections = buildFontMenuSections(ENTRIES, { canvasFamilies: ['Georgia'], favoriteNames: names });
      return { ...MENU, rows: buildMenuRows(sections, new Set(), ENTRIES) };
    };
    const starOff = (name: string) => ({ kind: 'toggleFavorite', name });
    const three = favoritesOf(['Arial', 'Barlow', 'Georgia']);
    // The next favourite, else the one before it.
    expect(menuKey(onRow('favorites|family-Barlow'), '*', three)).toEqual({
      state: onRow('favorites|bundled-Georgia'),
      effect: starOff('Barlow'),
    });
    expect(menuKey(onRow('favorites|bundled-Georgia'), '*', three)).toEqual({
      state: onRow('favorites|family-Barlow'),
      effect: starOff('Georgia'),
    });
    // The last favourite: the same font in another section.
    expect(menuKey(onRow('favorites|bundled-Georgia'), '*', favoritesOf(['Georgia']))).toEqual({
      state: onRow(CANVAS_GEORGIA),
      effect: starOff('Georgia'),
    });
    // A row elsewhere stays where it is.
    expect(menuKey(onRow(ARIAL), '*', three)).toEqual({ state: onRow(ARIAL), effect: starOff('Arial') });
  });

  it('leaves * to the browser when the menu has no stars', () => {
    expect(menuKey(onRow(ARIAL), '*', { ...MENU, hasStars: false })).toBeNull();
  });

  it.each<[string, MenuKeyState, string | undefined]>([
    ['a font row', onRow(ARIAL), 'menu-all-option-0'],
    ['a family row', onRow(FAMILY), 'menu-all-family-1'],
    ['the weight in the open submenu', inSubmenu(2), 'menu-member-2'],
    ['nothing when no row is active', onRow(null), undefined],
  ])('names %s as the active descendant', (_, state, id) => {
    expect(getActiveDescendantId('menu', state, MENU)).toBe(id);
  });

  it('moves nowhere in a menu with no rows', () => {
    expect(menuKey(onRow(null), 'ArrowDown', { ...MENU, rows: [] })).toEqual({ state: onRow(null) });
  });
});

describe('filterMenuSections', () => {
  const sections = buildFontMenuSections(ENTRIES, { canvasFamilies: ['Georgia', 'Barlow Black'], favoriteNames: ['Arial'] });
  const names = (filter: string) =>
    Object.fromEntries(
      filterMenuSections(sections, ENTRIES, filter).map((section) => [
        section.id,
        section.entryIndexes.map((index) => fontMenuEntryName(ENTRIES[index])),
      ]),
    );

  it('leaves every section as it is for an empty or blank filter', () => {
    expect(filterMenuSections(sections, ENTRIES, '')).toBe(sections);
    expect(filterMenuSections(sections, ENTRIES, '  ')).toBe(sections);
  });

  it('narrows every section to the names that contain the text, ignoring case', () => {
    expect(names('GEOR')).toEqual({ canvas: ['Georgia'], favorites: [], all: ['Georgia'] });
    expect(names('ar')).toEqual({ canvas: ['Barlow'], favorites: ['Arial'], all: ['Arial', 'Barlow'] });
  });

  it('finds a family by the name of one of its weights', () => {
    expect(names('black')).toEqual({ canvas: ['Barlow'], favorites: [], all: ['Barlow'] });
  });

  it('ignores accents and the spaces around the text', () => {
    expect(names(' géorgia ')).toEqual({ canvas: ['Georgia'], favorites: [], all: ['Georgia'] });
  });

  it('leaves every section empty when nothing matches', () => {
    expect(names('zzz')).toEqual({ canvas: [], favorites: [], all: [] });
  });
});

describe('filteredMenuRows', () => {
  const sections = buildFontMenuSections(ENTRIES, { canvasFamilies: ['Georgia'], favoriteNames: ['Arial'] });
  const collapsed = new Set(['all']);
  const rowNames = (filter: string) =>
    filteredMenuRows(sections, ENTRIES, collapsed, filter).rows.map(
      (row) => `${row.sectionId}: ${fontMenuEntryName(ENTRIES[row.entryIndex])}`,
    );

  it('keeps closed sections closed without a filter', () => {
    expect(filteredMenuRows(sections, ENTRIES, collapsed, '').filtering).toBe(false);
    expect(rowNames('')).toEqual(['canvas: Georgia', 'favorites: Arial']);
  });

  it('shows every section open with its matches while there is a filter', () => {
    expect(filteredMenuRows(sections, ENTRIES, collapsed, 'ar').filtering).toBe(true);
    expect(rowNames('ar')).toEqual(['favorites: Arial', 'all: Arial', 'all: Barlow']);
  });
});
