import { useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';

import type { FontMenuSection } from '../fonts/fontMenuSections';
import { buildMenuRows, filterMenuSections } from './fontMenuModel';
import type { Entry, MenuRow } from './fontMenuModel';
import { useEscapeStack } from './popover/useEscapeStack';

/** While a filter narrows the menu, every section shows what it matched. */
const NONE_COLLAPSED: ReadonlySet<string> = new Set();

const LIST_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Enter']);
const WEIGHTS_KEYS = new Set([...LIST_KEYS, 'ArrowLeft', 'ArrowRight', 'Home', 'End']);

/**
 * The keys that go from the filter field to the list it narrows: Up and Down
 * move through the rows, Enter picks one or opens its weights. Left, Right,
 * Home and End stay the field's, for its caret, but while a family's weights
 * are open, where the field has no use for them, they work in the weights as
 * they do from the list.
 */
export function isFilterListKey(key: string, weightsOpen: boolean): boolean {
  return (weightsOpen ? WEIGHTS_KEYS : LIST_KEYS).has(key);
}

interface FontMenuFilterOptions {
  popoverRef: RefObject<HTMLElement | null>;
  sections: readonly FontMenuSection[];
  entries: readonly Entry[];
  collapsedSections: ReadonlySet<string>;
  /** After the filter changed: the first row it shows, or null when it was cleared. */
  onChange: (firstRow: MenuRow | null, cleared: boolean) => void;
}

/**
 * The text the font menu is narrowed to, and the sections and rows it shows:
 * each section narrowed to its matches, none collapsed, while there is text;
 * the open sections' rows otherwise. Escape in the field clears a filter
 * first (it is on the Escape stack while it holds text, above the menu), and
 * closes the menu when the filter is empty.
 */
export function useFontMenuFilter({ popoverRef, sections, entries, collapsedSections, onChange }: FontMenuFilterOptions) {
  const [filter, setFilter] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  const rowsFor = (text: string) => {
    const shown = filterMenuSections(sections, entries, text);
    const filtering = shown !== sections;
    return { shown, filtering, rows: buildMenuRows(shown, filtering ? NONE_COLLAPSED : collapsedSections, entries) };
  };
  const view = useMemo(
    () => rowsFor(filter),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rowsFor reads only these
    [sections, entries, collapsedSections, filter],
  );

  function change(next: string) {
    setFilter(next);
    const cleared = next.trim() === '';
    onChange(cleared ? null : (rowsFor(next).rows[0] ?? null), cleared);
  }

  useEscapeStack(filter !== '', {
    parts: { anchorRef: popoverRef, panelRef: popoverRef },
    triggerRef: inputRef,
    keyboardIn: () => document.activeElement === inputRef.current,
    keepsFocus: true,
    close: () => change(''),
  });

  return { ...view, filter, change, inputRef };
}
