import { useCallback, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

import { groupFontOptions } from '../fonts/fontFamilyGroups';
import { FontMenu } from './FontMenu';
import { usePopover } from './popover/usePopover';
import { FONT_MENU_TAB_STOPS } from './useFontMenuFocus';
import {
  buildEntryIndexByFontIndex,
  getFontPreviewFamily,
  getSelectedFontIndex,
} from './fontMenuModel';
import type { FontOption } from './fontMenuModel';
import {
  loadCollapsedFontMenuSections,
  saveCollapsedFontMenuSections,
} from './fontMenuPreferences';

export type { FontOption } from './fontMenuModel';

interface FontFamilyPickerProps {
  disabled?: boolean;
  fonts: readonly FontOption[];
  labelId: string;
  mixed?: boolean;
  onChange: (family: string) => void;
  value: string;
}

/**
 * The font control of the text properties: the current font between two arrow
 * buttons that step through the fonts, and a menu of all of them (`FontMenu`).
 *
 * The menu is in sections with headers that close and open them: the ways to
 * import a font, the fonts the canvas uses, the favorites, and every font. A
 * font is listed in each section it belongs to, with the same star in each;
 * "All fonts" always has them all. While a section is scrolled through, its
 * header stays at the top of the menu.
 *
 * The weights of one typeface share a row that opens a submenu (see
 * `groupFontOptions`); the arrow buttons step through the flat list, one
 * weight after another. Left arrow, Enter or hovering opens a family's
 * submenu, which appears to its left; Right arrow or Escape leaves it.
 *
 * Every command is in reach of the keyboard: the arrows walk the fonts of all
 * sections, * stars the one they are on, and the section headers and import
 * commands are Tab stops (see `useFontMenuFocus`).
 */
export function FontFamilyPicker({
  disabled = false,
  fonts,
  labelId,
  mixed = false,
  onChange,
  value,
}: FontFamilyPickerProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();
  const [isOpen, setIsOpen] = useState(false);
  // Kept here, not in the menu, so that the sections stay as they were left
  // between openings even where the preferences cannot be stored.
  const [collapsedSections, setCollapsedSections] = useState<ReadonlySet<string>>(
    () => new Set(loadCollapsedFontMenuSections()),
  );

  // The inspector hands over a new list on every render, so on every frame of
  // a drag: the rows are worked out again only when the fonts themselves change.
  const fontsSignature = fonts
    .map((font) => `${font.kind}:${font.family}:${font.sourceName}`)
    .join('\n');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const entries = useMemo(() => groupFontOptions(fonts), [fontsSignature]);
  const entryIndexByFontIndex = useMemo(() => buildEntryIndexByFontIndex(entries), [entries]);

  const selectedIndex = getSelectedFontIndex(fonts, value);
  // Every row of the selected font is marked, in each section that lists it.
  const selectedFontIsListed = !mixed && fonts[selectedIndex]?.family === value;

  const closePicker = useCallback((restoreFocus: boolean) => {
    setIsOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  // The whole control is the menu's anchor: a press on Previous or Next font
  // keeps it open. The menu comes after the trigger in the order of Tab:
  // leaving it backwards goes to the trigger, and forwards to Next font.
  const popover = usePopover({
    isOpen,
    close: () => setIsOpen(false),
    triggerRef,
    anchorRef: rootRef,
    panelRef: popoverRef,
    alsoInside: submenuRef,
    stops: FONT_MENU_TAB_STOPS,
  });

  function selectFont(index: number) {
    const selectedFont = fonts[index];
    if (!selectedFont) {
      return;
    }
    onChange(selectedFont.family);
    closePicker(true);
  }

  function cycleSelection(step: -1 | 1) {
    if (fonts.length === 0) {
      return;
    }

    const nextIndex = (selectedIndex + step + fonts.length) % fonts.length;
    const nextFont = fonts[nextIndex];
    if (!nextFont) {
      return;
    }

    onChange(nextFont.family);
  }

  function toggleSection(sectionId: string) {
    setCollapsedSections((current) => {
      const next = new Set(current);
      if (!next.delete(sectionId)) {
        next.add(sectionId);
      }
      saveCollapsedFontMenuSections([...next]);
      return next;
    });
  }

  function handleTriggerClick() {
    if (disabled) {
      return;
    }
    if (isOpen) {
      closePicker(false);
      return;
    }
    setIsOpen(true);
  }

  function handleTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    popover.handleTriggerKeyDown(event);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (disabled) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(true);
    }
  }

  return (
    <div
      ref={rootRef}
      className={isOpen ? 'font-family-picker open' : 'font-family-picker'}
      data-editor-interactive="true"
    >
      <button
        aria-label="Previous font"
        className="font-family-picker-cycle-button"
        disabled={disabled}
        type="button"
        onClick={() => cycleSelection(-1)}
      >
        ↑
      </button>
      <button
        ref={triggerRef}
        aria-controls={menuId}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        aria-labelledby={labelId}
        className={[
          'font-family-picker-trigger',
          mixed ? 'font-family-picker-trigger-mixed' : '',
          isOpen ? 'font-family-picker-trigger-open' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        disabled={disabled}
        data-testid="font-family-picker-trigger"
        style={{
          fontFamily: mixed ? '"Trebuchet MS", sans-serif' : getFontPreviewFamily(value),
          fontStyle: 'normal',
          fontWeight: '400',
        }}
        type="button"
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className="font-family-picker-trigger-text">
          {mixed ? 'Mixed fonts' : value}
        </span>
      </button>
      <button
        aria-label="Next font"
        className="font-family-picker-cycle-button"
        disabled={disabled}
        type="button"
        onClick={() => cycleSelection(1)}
      >
        ↓
      </button>

      {isOpen ? (
        <FontMenu
          anchorRef={rootRef}
          popoverRef={popoverRef}
          submenuRef={submenuRef}
          collapsedSections={collapsedSections}
          entries={entries}
          menuId={menuId}
          selectedEntryIndex={entryIndexByFontIndex[selectedIndex] ?? 0}
          selectedFamily={selectedFontIsListed ? value : null}
          selectedFontIndex={mixed ? -1 : selectedIndex}
          triggerRef={triggerRef}
          onClose={closePicker}
          onPopoverKeyDown={popover.handlePanelKeyDown}
          onSelect={selectFont}
          onToggleSection={toggleSection}
        />
      ) : null}
    </div>
  );
}
