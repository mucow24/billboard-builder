import { memo, useLayoutEffect, useRef } from 'react';

import { fontMenuEntryName } from '../fonts/fontMenuSections';
import { getFontPreviewFamily, getInitialMemberIndex } from './fontMenuModel';
import type { Entry } from './fontMenuModel';

function StarIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
      <path d="M8 1.7l1.95 3.95 4.35.63-3.15 3.07.74 4.34L8 11.63l-3.89 2.05.74-4.34L1.7 6.28l4.35-.63z" />
    </svg>
  );
}

interface FontMenuRowProps {
  domId: string;
  entry: Entry;
  /** Whether the row is a favorite; null when the menu has no favorites, and so no stars. */
  favorite: boolean | null;
  isActive: boolean;
  isSelected: boolean;
  isSubmenuOpen: boolean;
  rowKey: string;
  submenuId: string;
}

/**
 * A row of the menu: a font, or a family that opens a submenu. It takes no
 * handlers: the menu finds the row a click or the pointer is on by its
 * `data-row-key`, so that a row is drawn again only when it itself changes.
 */
export const FontMenuRow = memo(function FontMenuRow({
  domId,
  entry,
  favorite,
  isActive,
  isSelected,
  isSubmenuOpen,
  rowKey,
  submenuId,
}: FontMenuRowProps) {
  const isFamily = entry.kind === 'family';
  const name = fontMenuEntryName(entry);
  const previewFont = getFontPreviewFamily(
    isFamily
      ? (entry.members[getInitialMemberIndex(entry, -1)]?.option.family ?? entry.label)
      : entry.option.family,
  );
  const elementRef = useRef<HTMLDivElement | null>(null);

  // The menu sets the row's font once the row is near view (see
  // `showFontPreviewsInView`). A row already in its font follows a change of it.
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (element?.dataset.previewShown) {
      element.style.fontFamily = previewFont;
    }
  }, [previewFont]);

  return (
    <div
      ref={elementRef}
      id={domId}
      aria-controls={isFamily && isSubmenuOpen ? submenuId : undefined}
      aria-expanded={isFamily ? isSubmenuOpen : undefined}
      aria-haspopup={isFamily ? 'listbox' : undefined}
      // The name alone: the row also holds its star, which has a name of its own.
      aria-label={name}
      aria-selected={isSelected}
      className={[
        'font-family-picker-option',
        isFamily ? 'font-family-picker-family' : '',
        isActive ? 'active' : '',
        isSubmenuOpen ? 'open' : '',
        isSelected ? 'selected' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-preview-font={previewFont}
      data-row-key={rowKey}
      role="option"
      // A symbol font's own name cannot be read in its preview.
      title={name}
    >
      <span
        className={isFamily ? 'font-family-picker-family-arrow' : 'font-family-picker-arrow-slot'}
        aria-hidden="true"
      />
      <span className="font-family-picker-option-text">{name}</span>
      {favorite === null ? null : (
        <button
          type="button"
          aria-label={favorite ? `Remove ${name} from favorites` : `Add ${name} to favorites`}
          aria-pressed={favorite}
          className="font-family-picker-star"
          data-favorite-toggle="true"
          tabIndex={-1}
          title={favorite ? 'Remove from favorites' : 'Add to favorites'}
        >
          <StarIcon />
        </button>
      )}
    </div>
  );
});
