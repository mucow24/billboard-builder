import type { RefObject } from 'react';

import { getFontPreviewFamily, getMemberDomId } from './fontMenuModel';
import type { FamilyEntry } from './fontMenuModel';
import { placeFontSubmenu } from './fontMenuPlacement';
import { PopoverPortal } from './popover/PopoverPortal';

interface FontWeightSubmenuProps {
  activeMemberIndex: number;
  family: FamilyEntry;
  /** Where the submenu writes its own element, for the menu to tell clicks in it from clicks outside. */
  elementRef: RefObject<HTMLDivElement | null>;
  id: string;
  menuId: string;
  /** Changes when the submenu is to be placed again beside its row, which moved. */
  placement: number;
  /** The scrolling list of the menu, whose parent is the menu's own box. */
  scrollerRef: RefObject<HTMLDivElement | null>;
  /** The DOM id of the family's row. */
  rowDomId: string;
  /** The font the text is set in, or null for mixed fonts. */
  selectedFamily: string | null;
  /** Where the submenu writes where the family's row was when the submenu was placed beside it. */
  rowTopRef: RefObject<number>;
  onActivateMember: (memberIndex: number) => void;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onSelect: (fontIndex: number) => void;
}

/**
 * The weights of a family, in a submenu beside its row. The focus stays on the
 * menu, which moves through the weights with `aria-activedescendant`.
 */
export function FontWeightSubmenu({
  activeMemberIndex,
  family,
  elementRef,
  id,
  menuId,
  placement,
  scrollerRef,
  rowDomId,
  rowTopRef,
  selectedFamily,
  onActivateMember,
  onPointerEnter,
  onPointerLeave,
  onSelect,
}: FontWeightSubmenuProps) {
  // The submenu is drawn outside the menu, which scrolls and would clip it, so
  // it is placed by hand: beside its family's row, to the left of the menu, and
  // inside the window. This runs before the browser paints, and writes the
  // place straight onto the element: nothing is drawn twice. The menu's own
  // scrolling does not move it: the submenu closes when its row scrolls away
  // from the pointer, and is placed again (`placement`) when its row moved
  // but is still under the pointer.
  function placeSubmenu(submenu: HTMLElement) {
    const row = document.getElementById(rowDomId);
    const scroller = scrollerRef.current;
    if (!row || !scroller) {
      return;
    }
    const rowRect = row.getBoundingClientRect();
    rowTopRef.current = rowRect.top;
    const { left, top } = placeFontSubmenu(
      {
        row: rowRect,
        list: scroller.getBoundingClientRect(),
        // The menu's own box, border included, is the scrolling list's parent.
        menu: (scroller.parentElement ?? scroller).getBoundingClientRect(),
        submenu: submenu.getBoundingClientRect(),
      },
      { width: window.innerWidth, height: window.innerHeight },
    );
    submenu.style.left = `${left}px`;
    submenu.style.top = `${top}px`;
  }

  return (
    <PopoverPortal panelRef={elementRef} place={placeSubmenu} placeKey={`${rowDomId} ${placement}`} scrollsWithin={[scrollerRef]}>
      <div
        id={id}
        ref={elementRef}
        aria-label={`${family.label} weights`}
        className="font-family-picker-submenu"
        data-editor-interactive="true"
        data-testid="font-family-picker-submenu"
        role="listbox"
        // Clicking in the submenu must not take the focus, and the keys, from the menu.
        onMouseDown={(event) => event.preventDefault()}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
      >
        {family.members.map((member, memberIndex) => {
          const isSelected = member.option.family === selectedFamily;
          return (
            <div
              key={`${member.option.kind}-${member.option.family}`}
              id={getMemberDomId(menuId, member.index)}
              aria-label={`${family.label} ${member.label}`}
              aria-selected={isSelected}
              className={[
                'font-family-picker-option',
                'font-family-picker-member',
                memberIndex === activeMemberIndex ? 'active' : '',
                isSelected ? 'selected' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              role="option"
              style={{ fontFamily: getFontPreviewFamily(member.option.family) }}
              title={member.option.family}
              onClick={() => onSelect(member.index)}
              onPointerEnter={() => onActivateMember(memberIndex)}
            >
              <span className="font-family-picker-option-text">{member.label}</span>
            </div>
          );
        })}
      </div>
    </PopoverPortal>
  );
}
