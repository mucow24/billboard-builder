/**
 * The font menu as data: its rows, their names in the DOM, and what each key
 * does to the place the keyboard is on.
 *
 * Pure: no React and no DOM, so every key is testable on its own. The menu
 * component holds a `MenuKeyState`, hands each key to `menuKey` and carries
 * out the effect it returns.
 */

import type { FontMenuEntry } from '../fonts/fontFamilyGroups';
import { fontMenuEntryFamilies, fontMenuEntryName } from '../fonts/fontMenuSections';
import type { FontMenuSection, FontMenuSectionId } from '../fonts/fontMenuSections';
import { normalizeForSearch } from './searchText';

export interface FontOption {
  family: string;
  sourceName: string;
  kind: 'system' | 'bundled' | 'uploaded';
}

export type Entry = FontMenuEntry<FontOption>;
export type FamilyEntry = Extract<Entry, { kind: 'family' }>;

/** One row of the open menu. A font is a row in each section that lists it. */
export interface MenuRow {
  /** Names the row among all rows, and stays the same while the list of fonts changes around it. */
  key: string;
  sectionId: FontMenuSectionId;
  entryIndex: number;
}

export function getFontPreviewFamily(family: string) {
  return `${JSON.stringify(family)}, "Trebuchet MS", sans-serif`;
}

export function getSelectedFontIndex(fonts: readonly FontOption[], value: string) {
  const selectedIndex = fonts.findIndex((font) => font.family === value);
  return selectedIndex >= 0 ? selectedIndex : 0;
}

/** The member a family's submenu opens on: the selected font if it is one of them, else the regular weight. */
export function getInitialMemberIndex(entry: FamilyEntry, selectedFontIndex: number) {
  const selectedMember = entry.members.findIndex((member) => member.index === selectedFontIndex);
  if (selectedMember >= 0) {
    return selectedMember;
  }
  const regularMember = entry.members.findIndex(
    (member) => member.option.family.toLowerCase() === entry.label.toLowerCase(),
  );
  return Math.max(regularMember, 0);
}

function getEntryKey(entry: Entry) {
  return entry.kind === 'family'
    ? `family-${entry.label}`
    : `${entry.option.kind}-${entry.option.family}`;
}

export function toMenuRow(
  sectionId: FontMenuSectionId,
  entryIndex: number,
  entries: readonly Entry[],
): MenuRow {
  return { key: `${sectionId}|${getEntryKey(entries[entryIndex])}`, sectionId, entryIndex };
}

/**
 * The sections narrowed to the rows whose name contains `filter`, ignoring
 * case and accents: a family's name or the name of one of its weights. Every
 * section is narrowed alike. An empty filter leaves the sections as they are.
 */
export function filterMenuSections(
  sections: readonly FontMenuSection[],
  entries: readonly Entry[],
  filter: string,
): readonly FontMenuSection[] {
  const needle = normalizeForSearch(filter.trim());
  if (needle === '') {
    return sections;
  }
  const matches = (entry: Entry) =>
    [fontMenuEntryName(entry), ...fontMenuEntryFamilies(entry)].some((name) => normalizeForSearch(name).includes(needle));
  return sections.map((section) => ({
    ...section,
    entryIndexes: section.entryIndexes.filter((index) => matches(entries[index])),
  }));
}

/** The rows the keyboard moves through: those of the open sections, top to bottom. */
export function buildMenuRows(
  sections: readonly FontMenuSection[],
  collapsedSections: ReadonlySet<string>,
  entries: readonly Entry[],
): MenuRow[] {
  return sections.flatMap((section) =>
    collapsedSections.has(section.id)
      ? []
      : section.entryIndexes.map((entryIndex) => toMenuRow(section.id, entryIndex, entries)),
  );
}

/** While a filter narrows the menu, every section shows what it matched. */
const NONE_COLLAPSED: ReadonlySet<string> = new Set();

/**
 * What the menu shows for a filter: each section narrowed to its matches and
 * none collapsed while there is text, the open sections' rows otherwise.
 */
export function filteredMenuRows(
  sections: readonly FontMenuSection[],
  entries: readonly Entry[],
  collapsedSections: ReadonlySet<string>,
  filter: string,
) {
  const shown = filterMenuSections(sections, entries, filter);
  const filtering = shown !== sections;
  return { shown, filtering, rows: buildMenuRows(shown, filtering ? NONE_COLLAPSED : collapsedSections, entries) };
}

/** Which row of "All fonts" each font of the flat list is in. */
export function buildEntryIndexByFontIndex(entries: readonly Entry[]) {
  const result: number[] = [];
  entries.forEach((entry, entryIndex) => {
    if (entry.kind === 'font') {
      result[entry.index] = entryIndex;
    } else {
      entry.members.forEach((member) => {
        result[member.index] = entryIndex;
      });
    }
  });
  return result;
}

export function findRow(rows: readonly MenuRow[], key: string | null) {
  return key === null ? undefined : rows.find((row) => row.key === key);
}

export function getRowDomId(menuId: string, row: MenuRow, entries: readonly Entry[]) {
  const entry = entries[row.entryIndex];
  return entry.kind === 'family'
    ? `${menuId}-${row.sectionId}-family-${row.entryIndex}`
    : `${menuId}-${row.sectionId}-option-${entry.index}`;
}

/** The list of a section's rows, one per section. */
export function getSectionListId(menuId: string, sectionId: FontMenuSectionId) {
  return `${menuId}-${sectionId}-list`;
}

export function getMemberDomId(menuId: string, fontIndex: number) {
  return `${menuId}-member-${fontIndex}`;
}

/** Where the keyboard is in the open menu. */
export interface MenuKeyState {
  activeRowKey: string | null;
  /** The row whose submenu is open; the keys then move within the submenu. */
  openRowKey: string | null;
  /** The member the keyboard is on in the open submenu. */
  activeMemberIndex: number;
}

/** What a key works on besides the state. */
export interface MenuKeyContext {
  rows: readonly MenuRow[];
  entries: readonly Entry[];
  /** The selected font in the flat list, or -1 when there is none (mixed fonts). */
  selectedFontIndex: number;
  /** Whether the rows have stars: the menu keeps favorites. */
  hasStars: boolean;
}

/** What the menu does besides taking the new state. */
export type MenuKeyEffect =
  | { kind: 'scrollToRow'; rowKey: string }
  | { kind: 'scrollToMember'; memberIndex: number }
  | { kind: 'select'; fontIndex: number }
  /** Stars the row called `name`, or takes its star away. */
  | { kind: 'toggleFavorite'; name: string }
  | { kind: 'close' };

export interface MenuKeyResult {
  state: MenuKeyState;
  effect?: MenuKeyEffect;
}

/** The family whose submenu is open, if any: the open row must be one of the rows shown, and a family. */
export function getOpenFamily(state: MenuKeyState, { rows, entries }: MenuKeyContext) {
  const openRow = findRow(rows, state.openRowKey);
  const entry = openRow ? entries[openRow.entryIndex] : undefined;
  return entry?.kind === 'family' ? entry : null;
}

/** The state with the submenu of `row` open; null when the row is not a family. */
export function openSubmenu(
  state: MenuKeyState,
  row: MenuRow,
  { entries, selectedFontIndex }: MenuKeyContext,
): MenuKeyState | null {
  const entry = entries[row.entryIndex];
  if (entry?.kind !== 'family') {
    return null;
  }
  return {
    activeRowKey: row.key,
    openRowKey: row.key,
    activeMemberIndex:
      state.openRowKey === row.key
        ? state.activeMemberIndex
        : getInitialMemberIndex(entry, selectedFontIndex),
  };
}

/**
 * The key that stars the active row, or takes its star away: a star, and not
 * a letter, so that letters stay free to jump to fonts by name.
 */
export const STAR_KEY = '*';

/** The DOM id of what the keyboard is on: the weight in the open submenu, or the active row. */
export function getActiveDescendantId(menuId: string, state: MenuKeyState, menu: MenuKeyContext) {
  const member = getOpenFamily(state, menu)?.members[state.activeMemberIndex];
  if (member) {
    return getMemberDomId(menuId, member.index);
  }
  const row = findRow(menu.rows, state.activeRowKey);
  return row ? getRowDomId(menuId, row, menu.entries) : undefined;
}

const clamp = (index: number, count: number) => Math.max(0, Math.min(index, count - 1));

/** Keys while a family's submenu is open: they move within it. */
function submenuKey(state: MenuKeyState, key: string, family: FamilyEntry): MenuKeyResult | null {
  const moveTo = (memberIndex: number): MenuKeyResult => {
    const next = clamp(memberIndex, family.members.length);
    return {
      state: { ...state, activeMemberIndex: next },
      effect: { kind: 'scrollToMember', memberIndex: next },
    };
  };
  switch (key) {
    case 'ArrowDown':
      return moveTo(state.activeMemberIndex + 1);
    case 'ArrowUp':
      return moveTo(state.activeMemberIndex - 1);
    case 'Home':
      return moveTo(0);
    case 'End':
      return moveTo(family.members.length - 1);
    case 'Enter':
    case ' ': {
      const member = family.members[state.activeMemberIndex];
      return member ? { state, effect: { kind: 'select', fontIndex: member.index } } : { state };
    }
    case 'ArrowRight':
    case 'Escape':
      return { state: { ...state, openRowKey: null } };
    case 'ArrowLeft':
      return { state };
    default:
      return null;
  }
}

/**
 * The row the keyboard goes to when the row at `index` leaves the menu: the
 * next of its section, else the one before it, else the same font in another
 * section, else the nearest row.
 */
function rowInPlaceOf(rows: readonly MenuRow[], index: number): MenuRow | undefined {
  const leaving = rows[index];
  const sameSection = (row: MenuRow | undefined) => (row?.sectionId === leaving.sectionId ? row : undefined);
  return (
    sameSection(rows[index + 1]) ??
    sameSection(rows[index - 1]) ??
    rows.find((row) => row.entryIndex === leaving.entryIndex && row.sectionId !== leaving.sectionId) ??
    rows[index + 1] ??
    rows[index - 1]
  );
}

/** Keys in the menu itself. */
function listKey(state: MenuKeyState, key: string, menu: MenuKeyContext): MenuKeyResult | null {
  const { rows, entries } = menu;
  const activeRowIndex = rows.findIndex((row) => row.key === state.activeRowKey);
  const activeRow = rows[activeRowIndex];
  const activeEntry = activeRow ? entries[activeRow.entryIndex] : undefined;
  const moveTo = (rowIndex: number): MenuKeyResult => {
    const row = rows[clamp(rowIndex, rows.length)];
    return row
      ? { state: { ...state, activeRowKey: row.key }, effect: { kind: 'scrollToRow', rowKey: row.key } }
      : { state };
  };
  switch (key) {
    case 'ArrowDown':
      return moveTo(activeRowIndex + 1);
    case 'ArrowUp':
      return moveTo(activeRowIndex - 1);
    case 'Home':
      return moveTo(0);
    case 'End':
      return moveTo(rows.length - 1);
    case 'ArrowLeft': {
      const opened = activeRow ? openSubmenu(state, activeRow, menu) : null;
      return opened ? { state: opened } : null;
    }
    case 'Enter':
    case ' ': {
      const opened = activeRow ? openSubmenu(state, activeRow, menu) : null;
      if (opened) {
        return { state: opened };
      }
      return activeEntry?.kind === 'font'
        ? { state, effect: { kind: 'select', fontIndex: activeEntry.index } }
        : { state };
    }
    case 'Escape':
      return { state, effect: { kind: 'close' } };
    case STAR_KEY: {
      if (!menu.hasStars) {
        return null;
      }
      if (!activeEntry) {
        return { state };
      }
      // A row of Favorites leaves it with its star: the keyboard moves on before it goes.
      const stays = activeRow.sectionId === 'favorites' ? rowInPlaceOf(rows, activeRowIndex) : activeRow;
      return {
        state: { ...state, activeRowKey: stays?.key ?? state.activeRowKey },
        effect: { kind: 'toggleFavorite', name: fontMenuEntryName(activeEntry) },
      };
    }
    default:
      return null;
  }
}

/**
 * What `key` does in the open menu: the new state and an effect, or null when
 * the key is not one of the menu's and is left to the browser.
 */
export function menuKey(
  state: MenuKeyState,
  key: string,
  menu: MenuKeyContext,
): MenuKeyResult | null {
  const openFamily = getOpenFamily(state, menu);
  return openFamily ? submenuKey(state, key, openFamily) : listKey(state, key, menu);
}
