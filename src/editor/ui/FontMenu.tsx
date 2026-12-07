import { useMemo, useRef, useState } from 'react';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  RefObject,
} from 'react';

import { buildFontMenuSections, fontMenuEntryName } from '../fonts/fontMenuSections';
import { useFontImport } from './FontImportContext';
import { useFontMenuData } from './FontMenuContext';
import {
  findRow,
  getActiveDescendantId,
  getOpenFamily,
  getRowDomId,
  getSectionListId,
  menuKey,
  openSubmenu,
} from './fontMenuModel';
import type { Entry, MenuKeyContext, MenuKeyResult, MenuKeyState, MenuRow } from './fontMenuModel';
import { FontMenuFilterField, FontMenuNoMatch } from './FontMenuFilter';
import { FontMenuImports, FontMenuSection } from './FontMenuSection';
import { FontWeightSubmenu } from './FontWeightSubmenu';
import { PopoverPortal } from './popover/PopoverPortal';
import { isFilterListKey, useFontMenuFilter } from './useFontMenuFilter';
import { useFontMenuFocus, useScrollAfterDraw, useWeightsEscape } from './useFontMenuFocus';
import { useFontMenuPlacement } from './useFontMenuPlacement';
import { useFontPreviewsInView } from './useFontPreviewsInView';
import { useSubmenuHoverIntent } from './useSubmenuHoverIntent';

/** The section of the import commands, which is not a list of fonts. */
const IMPORT_SECTION_ID = 'import';

interface FontMenuProps {
  /** The font control the menu hangs from. */
  anchorRef: RefObject<HTMLDivElement | null>;
  /** Where the menu writes its own element, and its weight submenu's: both are inside the popover. */
  popoverRef: RefObject<HTMLDivElement | null>;
  submenuRef: RefObject<HTMLDivElement | null>;
  collapsedSections: ReadonlySet<string>;
  entries: readonly Entry[];
  menuId: string;
  /** The font the text is set in, when the menu lists it; null otherwise, and for mixed fonts. */
  selectedFamily: string | null;
  /** The row of "All fonts" of the selected font, or of the first font when it is not listed. */
  selectedEntryIndex: number;
  /** The selected font in the flat list, or -1 for mixed fonts. */
  selectedFontIndex: number;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onClose: (restoreFocus: boolean) => void;
  /** The popover's own keys: Tab past the first or the last of the menu's Tab stops leaves the menu. */
  onPopoverKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  onSelect: (fontIndex: number) => void;
  onToggleSection: (sectionId: string) => void;
}

/**
 * The open font menu: the import commands, then the fonts in sections, each
 * under a header that closes and opens it, and the submenu of a family's
 * weights. It is drawn on the page itself, under the font control.
 */
export function FontMenu({
  anchorRef,
  popoverRef,
  submenuRef,
  collapsedSections,
  entries,
  menuId,
  selectedFamily,
  selectedEntryIndex,
  selectedFontIndex,
  triggerRef,
  onClose,
  onPopoverKeyDown,
  onSelect,
  onToggleSection,
}: FontMenuProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const submenuId = `${menuId}-submenu`;

  const fontImport = useFontImport();
  const menuData = useFontMenuData();
  const canvasFamilies = menuData?.canvasFamilies ?? null;
  const favoriteNames = menuData?.favoriteNames ?? null;
  const sections = useMemo(
    () => buildFontMenuSections(entries, { canvasFamilies, favoriteNames }),
    [entries, canvasFamilies, favoriteNames],
  );
  const favoriteNameSet = useMemo(
    () => (favoriteNames ? new Set(favoriteNames) : null),
    [favoriteNames],
  );
  const filterState = useFontMenuFilter({ popoverRef, sections, entries, collapsedSections, onChange: changeFilter });
  const { filtering, rows, shown: shownSections } = filterState;
  // The selected font's row is back in the list only once the cleared filter is drawn.
  const scrollAfterDraw = useScrollAfterDraw(rows);
  const keyContext: MenuKeyContext = { rows, entries, selectedFontIndex, hasStars: favoriteNameSet !== null };
  const filterId = `${menuId}-filter`;

  // The menu opens on the first row of the selected font: in "In this canvas",
  // when the menu has that section. The filter field takes the focus.
  const [initialRow] = useState(() => {
    const row = rows.find((candidate) => candidate.entryIndex === selectedEntryIndex) ?? rows[0];
    return {
      key: row?.key ?? null,
      domId: row ? getRowDomId(menuId, row, entries) : null,
      listId: row ? getSectionListId(menuId, row.sectionId) : null,
    };
  });
  const [keyState, setKeyState] = useState<MenuKeyState>({
    activeRowKey: initialRow.key,
    openRowKey: null,
    activeMemberIndex: 0,
  });

  const openFamily = getOpenFamily(keyState, keyContext);
  const openRow = openFamily ? findRow(rows, keyState.openRowKey) : undefined;
  const openRowDomId = openRow ? getRowDomId(menuId, openRow, entries) : null;
  const activeRow = findRow(rows, keyState.activeRowKey);
  // The one list in the order of Tab: the active row's, else the first.
  const tabbableSectionId =
    activeRow?.sectionId ??
    rows[0]?.sectionId ??
    sections.find((section) => !collapsedSections.has(section.id))?.id;

  const hover = useSubmenuHoverIntent({
    openRowKey: openRow?.key ?? null,
    openRowDomId,
    followRow,
    closeSubmenu,
  });

  /**
   * A new filter puts the keyboard on the first row it leaves, at the top of
   * the menu; an empty one puts it back on the selected font's row.
   */
  function changeFilter(firstRow: MenuRow | null, cleared: boolean) {
    hover.clearSwitchTimer();
    setKeyState({ activeRowKey: cleared ? initialRow.key : (firstRow?.key ?? null), openRowKey: null, activeMemberIndex: 0 });
    if (cleared) scrollAfterDraw(initialRow.domId);
    else if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
  }

  function closeSubmenu() {
    setKeyState((current) => ({ ...current, openRowKey: null }));
  }

  /** Opens the submenu of `row`, if it is a family. Returns whether it did. */
  function showSubmenu(row: MenuRow | undefined) {
    const next = row ? openSubmenu(keyState, row, keyContext) : null;
    if (next) {
      hover.clearSwitchTimer();
      setKeyState(next);
    }
    return next !== null;
  }

  function followRow(rowKey: string | null) {
    if (!showSubmenu(findRow(rows, rowKey))) {
      closeSubmenu();
    }
  }

  function scrollIntoView(domId: string | undefined) {
    if (domId) {
      document.getElementById(domId)?.scrollIntoView({ block: 'nearest' });
    }
  }

  const placeMenu = useFontMenuPlacement({
    anchorRef,
    popoverRef,
    scrollerRef,
    focusId: filterId,
    scrollToId: initialRow.domId,
  });

  // After the menu is placed and its selected row scrolled to.
  const showFontPreviewsInView = useFontPreviewsInView(scrollerRef);
  const focus = useFontMenuFocus({
    popoverRef,
    scrollerRef,
    activeListId: activeRow ? getSectionListId(menuId, activeRow.sectionId) : null,
  });

  useWeightsEscape(openFamily !== null, { popoverRef, submenuRef, filterRef: filterState.inputRef, close: closeSubmenu });

  function toggleSection(sectionId: string) {
    focus.moveFocusOutOfSection(`${menuId}-${sectionId}-header`, `${menuId}-${sectionId}-body`);
    hover.clearSwitchTimer();
    closeSubmenu();
    onToggleSection(sectionId);
  }

  /** Takes the state a key leads to, and does what else it asks for. */
  function applyMenuKey({ state, effect }: MenuKeyResult) {
    if (state.openRowKey !== keyState.openRowKey) {
      hover.clearSwitchTimer();
    }
    setKeyState(state);
    switch (effect?.kind) {
      case 'scrollToRow':
      case 'scrollToMember':
        scrollIntoView(getActiveDescendantId(menuId, state, keyContext));
        break;
      case 'select':
        onSelect(effect.fontIndex);
        break;
      case 'toggleFavorite':
        menuData?.toggleFavorite(effect.name);
        break;
      case 'close':
        onClose(true);
        break;
    }
  }

  /**
   * The keys of a list go to `menuKey`; Escape anywhere in the menu closes it.
   * Escape and Tab are the popover's first (`useEscapeStack`, `usePopover`).
   */
  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const inList = event.target instanceof Element && event.target.getAttribute('role') === 'listbox';
    const inFilter = event.target === filterState.inputRef.current && isFilterListKey(event.key, openFamily !== null);
    // The list drives the submenu: Tab takes the focus, and the keys, off it.
    if (inList && event.key === 'Tab' && openFamily) {
      applyMenuKey({ state: { ...keyState, openRowKey: null } });
    }
    onPopoverKeyDown(event);
    if (event.defaultPrevented) {
      return;
    }
    let result: MenuKeyResult | null = null;
    if (inList || inFilter) {
      result = menuKey(keyState, event.key, keyContext);
    } else if (event.key === 'Escape') {
      result = { state: keyState, effect: { kind: 'close' } };
    }
    if (result) {
      event.preventDefault();
      event.stopPropagation();
      applyMenuKey(result);
    }
  }

  function handleListClick(event: ReactMouseEvent<HTMLDivElement>) {
    if (!(event.target instanceof Element)) {
      return;
    }
    const rowKey = event.target.closest('[data-row-key]')?.getAttribute('data-row-key') ?? null;
    const row = findRow(rows, rowKey);
    if (!row) {
      return;
    }
    const entry = entries[row.entryIndex];
    if (event.target.closest('[data-favorite-toggle]')) {
      // A row of Favorites leaves with its star, and its submenu with it: it must not come back.
      if (row.sectionId === 'favorites' && row.key === keyState.openRowKey) closeSubmenu();
      menuData?.toggleFavorite(fontMenuEntryName(entry));
    } else if (entry.kind === 'family') {
      showSubmenu(row);
    } else {
      onSelect(entry.index);
    }
  }

  const activeDescendantId = getActiveDescendantId(menuId, keyState, keyContext);

  return (
    <>
      <PopoverPortal panelRef={popoverRef} place={placeMenu}>
        <div
          ref={popoverRef}
          id={menuId}
          className="font-family-picker-popover"
          data-editor-interactive="true"
          onKeyDown={handleKeyDown}
          onMouseDown={focus.handleMouseDown}
          onPointerLeave={hover.handleMenuPointerLeave}
        >
          <FontMenuFilterField id={filterId} activeDescendantId={activeDescendantId} state={filterState} />
          <div
            ref={scrollerRef}
            className="font-family-picker-scroller"
            data-testid="font-family-picker-scroller"
            onScroll={() => {
              showFontPreviewsInView();
              hover.handleScroll();
            }}
          >
            {fontImport ? (
              <FontMenuImports
                actions={fontImport}
                collapsed={collapsedSections.has(IMPORT_SECTION_ID)}
                menuId={menuId}
                triggerRef={triggerRef}
                onClose={onClose}
                onToggle={() => toggleSection(IMPORT_SECTION_ID)}
              />
            ) : null}
            {/* One click and one pointer handler for all the rows, which have none of their own. */}
            <div onClick={handleListClick} onPointerMove={hover.handleListPointerMove}>
              {filtering && rows.length === 0 ? <FontMenuNoMatch filter={filterState.filter} /> : null}
              {shownSections.map((section) => filtering && section.entryIndexes.length === 0 ? null : (
                <FontMenuSection
                  key={section.id}
                  activeDescendantId={
                    section.id === activeRow?.sectionId ? activeDescendantId : undefined
                  }
                  activeRowKey={openFamily ? null : keyState.activeRowKey}
                  collapsed={!filtering && collapsedSections.has(section.id)}
                  entries={entries}
                  favoriteNames={favoriteNameSet}
                  menuId={menuId}
                  openRowKey={openRow?.key ?? null}
                  ownsSubmenu={openRow?.sectionId === section.id}
                  section={section}
                  selectedEntryIndex={selectedFamily === null ? null : selectedEntryIndex}
                  submenuId={submenuId}
                  tabbable={section.id === tabbableSectionId}
                  // A search shows every section open: a toggle then would be saved unseen.
                  onToggle={() => { if (!filtering) toggleSection(section.id); }}
                />
              ))}
            </div>
          </div>
        </div>
      </PopoverPortal>
      {openFamily && openRowDomId ? (
        <FontWeightSubmenu
          activeMemberIndex={keyState.activeMemberIndex}
          elementRef={submenuRef}
          family={openFamily}
          id={submenuId}
          menuId={menuId}
          placement={hover.submenuPlacement}
          rowDomId={openRowDomId}
          rowTopRef={hover.openRowTopRef}
          scrollerRef={scrollerRef}
          selectedFamily={selectedFamily}
          onActivateMember={(memberIndex) =>
            setKeyState((current) => ({ ...current, activeMemberIndex: memberIndex }))
          }
          onPointerEnter={hover.clearSwitchTimer}
          onPointerLeave={hover.closeSubmenuSoon}
          onSelect={onSelect}
        />
      ) : null}
    </>
  );
}
