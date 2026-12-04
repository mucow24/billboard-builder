import { useMemo, useRef, useState } from 'react';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  RefObject,
} from 'react';
import { createPortal } from 'react-dom';

import { buildFontMenuSections, fontMenuEntryName } from '../fonts/fontMenuSections';
import { useFontImport } from './FontImportContext';
import { useFontMenuData } from './FontMenuContext';
import {
  buildMenuRows,
  findRow,
  getMemberDomId,
  getOpenFamily,
  getRowDomId,
  menuKey,
  openSubmenu,
} from './fontMenuModel';
import type { Entry, MenuKeyContext, MenuKeyResult, MenuKeyState, MenuRow } from './fontMenuModel';
import { FontMenuImports, FontMenuSection } from './FontMenuSection';
import { FontWeightSubmenu } from './FontWeightSubmenu';
import { useFontMenuPlacement } from './useFontMenuPlacement';
import { useFontPreviewsInView } from './useFontPreviewsInView';
import { useSubmenuHoverIntent } from './useSubmenuHoverIntent';

/** The section of the import commands, which is not a list of fonts. */
const IMPORT_SECTION_ID = 'import';

interface FontMenuProps {
  /** The font control the menu hangs from. A press on it is not a press outside the menu. */
  anchorRef: RefObject<HTMLDivElement | null>;
  collapsedSections: ReadonlySet<string>;
  entries: readonly Entry[];
  labelId: string;
  menuId: string;
  /** The font the text is set in, when the menu lists it; null otherwise, and for mixed fonts. */
  selectedFamily: string | null;
  /** The row of "All fonts" of the selected font, or of the first font when it is not listed. */
  selectedEntryIndex: number;
  /** The selected font in the flat list, or -1 for mixed fonts. */
  selectedFontIndex: number;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onClose: (restoreFocus: boolean) => void;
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
  collapsedSections,
  entries,
  labelId,
  menuId,
  selectedFamily,
  selectedEntryIndex,
  selectedFontIndex,
  triggerRef,
  onClose,
  onSelect,
  onToggleSection,
}: FontMenuProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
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
  const rows = useMemo(
    () => buildMenuRows(sections, collapsedSections, entries),
    [sections, collapsedSections, entries],
  );
  const keyContext: MenuKeyContext = { rows, entries, selectedFontIndex };

  // The menu opens on the first row of the selected font: in "In this canvas",
  // when the menu has that section.
  const [initialRow] = useState(() => {
    const row = rows.find((candidate) => candidate.entryIndex === selectedEntryIndex) ?? rows[0];
    return { key: row?.key ?? null, domId: row ? getRowDomId(menuId, row, entries) : null };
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

  const hover = useSubmenuHoverIntent({
    openRowKey: openRow?.key ?? null,
    openRowDomId,
    followRow,
    closeSubmenu,
  });

  function closeSubmenu() {
    setKeyState((current) => ({ ...current, openRowKey: null }));
  }

  function showSubmenu(row: MenuRow) {
    const next = openSubmenu(keyState, row, keyContext);
    if (next) {
      hover.clearSwitchTimer();
      setKeyState(next);
    }
  }

  function followRow(rowKey: string | null) {
    const row = findRow(rows, rowKey);
    const next = row ? openSubmenu(keyState, row, keyContext) : null;
    if (next) {
      hover.clearSwitchTimer();
      setKeyState(next);
    } else {
      closeSubmenu();
    }
  }

  function scrollRowIntoView(row: MenuRow | undefined) {
    if (row) {
      document.getElementById(getRowDomId(menuId, row, entries))?.scrollIntoView({ block: 'nearest' });
    }
  }

  useFontMenuPlacement({
    anchorRef,
    popoverRef,
    scrollerRef,
    submenuRef,
    focusId: menuId,
    scrollToId: initialRow.domId,
    onClose,
  });

  // After the menu is placed and its selected row scrolled to.
  const showFontPreviewsInView = useFontPreviewsInView(scrollerRef);

  function toggleSection(sectionId: string) {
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
        scrollRowIntoView(findRow(rows, effect.rowKey));
        break;
      case 'scrollToMember': {
        const member = openFamily?.members[effect.memberIndex];
        if (member) {
          document
            .getElementById(getMemberDomId(menuId, member.index))
            ?.scrollIntoView({ block: 'nearest' });
        }
        break;
      }
      case 'select':
        onSelect(effect.fontIndex);
        break;
      case 'close':
        onClose(true);
        break;
    }
  }

  function handleListboxKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Tab') {
      onClose(false);
      return;
    }
    const result = menuKey(keyState, event.key, keyContext);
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
      menuData?.toggleFavorite(fontMenuEntryName(entry));
    } else if (entry.kind === 'family') {
      showSubmenu(row);
    } else {
      onSelect(entry.index);
    }
  }

  /** Clicking a header or a star must not take the focus, and the keys, from the list. */
  function keepFocusOnList(event: ReactMouseEvent<HTMLElement>) {
    if (event.target instanceof Element && event.target.closest('button')) {
      event.preventDefault();
    }
  }

  const activeMember = openFamily?.members[keyState.activeMemberIndex];
  let activeDescendantId: string | undefined;
  if (activeMember) {
    activeDescendantId = getMemberDomId(menuId, activeMember.index);
  } else if (activeRow) {
    activeDescendantId = getRowDomId(menuId, activeRow, entries);
  }

  return (
    <>
      {createPortal(
        <div
          ref={popoverRef}
          className="font-family-picker-popover"
          data-editor-interactive="true"
          onPointerLeave={hover.handleMenuPointerLeave}
        >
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
            <div
              id={menuId}
              aria-activedescendant={activeDescendantId}
              aria-labelledby={labelId}
              aria-owns={openFamily ? submenuId : undefined}
              className="font-family-picker-listbox"
              data-testid="font-family-picker-listbox"
              role="listbox"
              tabIndex={0}
              onClick={handleListClick}
              onKeyDown={handleListboxKeyDown}
              onMouseDown={keepFocusOnList}
              onPointerMove={hover.handleListPointerMove}
            >
              {sections.map((section) => (
                <FontMenuSection
                  key={section.id}
                  activeRowKey={openFamily ? null : keyState.activeRowKey}
                  collapsed={collapsedSections.has(section.id)}
                  entries={entries}
                  favoriteNames={favoriteNameSet}
                  menuId={menuId}
                  openRowKey={openRow?.key ?? null}
                  section={section}
                  selectedEntryIndex={selectedFamily === null ? null : selectedEntryIndex}
                  submenuId={submenuId}
                  onToggle={() => toggleSection(section.id)}
                />
              ))}
            </div>
          </div>
        </div>,
        document.body,
      )}
      {openFamily && openRowDomId ? (
        <FontWeightSubmenu
          activeMemberIndex={keyState.activeMemberIndex}
          elementRef={submenuRef}
          family={openFamily}
          id={submenuId}
          menuId={menuId}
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
