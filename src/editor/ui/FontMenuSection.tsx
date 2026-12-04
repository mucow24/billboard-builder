import type { RefObject } from 'react';

import { fontMenuEntryName } from '../fonts/fontMenuSections';
import type { FontMenuSection as Section } from '../fonts/fontMenuSections';
import type { FontImportActions } from './FontImportContext';
import { getRowDomId, toMenuRow } from './fontMenuModel';
import type { Entry } from './fontMenuModel';
import { FontMenuRow } from './FontMenuRow';

/** Why "Import font from Google…" is greyed out, as its tooltip. */
const GOOGLE_IMPORT_UNAVAILABLE_HINT =
  'Not available: this build has no Google Fonts API key (VITE_GOOGLE_FONTS_API_KEY in .env.local).';

interface SectionHeaderProps {
  bodyId: string;
  expanded: boolean;
  headerId: string;
  title: string;
  onToggle: () => void;
}

/** The header of a section, which closes and opens it. */
function SectionHeader({ bodyId, expanded, headerId, title, onToggle }: SectionHeaderProps) {
  return (
    <button
      type="button"
      id={headerId}
      aria-controls={bodyId}
      aria-expanded={expanded}
      className="property-block-toggle font-menu-section-toggle"
      tabIndex={-1}
      onClick={onToggle}
    >
      <span>{title}</span>
      <span className="property-block-toggle-icon" aria-hidden="true">
        {expanded ? '▾' : '▸'}
      </span>
    </button>
  );
}

interface FontMenuImportsProps {
  actions: FontImportActions;
  collapsed: boolean;
  menuId: string;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onClose: (restoreFocus: boolean) => void;
  onToggle: () => void;
}

/** The section of the import commands, which is not a list of fonts. */
export function FontMenuImports({
  actions,
  collapsed,
  menuId,
  triggerRef,
  onClose,
  onToggle,
}: FontMenuImportsProps) {
  const bodyId = `${menuId}-import-body`;
  return (
    <section
      className={collapsed ? 'font-menu-section collapsed' : 'font-menu-section expanded'}
      data-testid="font-menu-section-import"
      onMouseDown={(event) => {
        // The header only: the import buttons take the focus themselves.
        if (event.target instanceof Element && event.target.closest('.font-menu-section-toggle')) {
          event.preventDefault();
        }
      }}
    >
      <SectionHeader
        bodyId={bodyId}
        expanded={!collapsed}
        headerId={`${menuId}-import-header`}
        title="Import"
        onToggle={onToggle}
      />
      {collapsed ? null : (
        <div id={bodyId} className="font-family-picker-imports">
          <button
            type="button"
            className="font-family-picker-import"
            onClick={() => {
              actions.importFromFile();
              onClose(true);
            }}
          >
            Import font from file…
          </button>
          {/* Always listed. Without a key for Google Fonts it is greyed out and
              says why: an item that is simply missing looks like a bug. It is
              not `disabled`, which would keep its tooltip from showing. */}
          <button
            type="button"
            aria-disabled={actions.importFromGoogle ? undefined : true}
            className="font-family-picker-import"
            title={actions.importFromGoogle ? undefined : GOOGLE_IMPORT_UNAVAILABLE_HINT}
            onClick={() => {
              if (!actions.importFromGoogle) {
                return;
              }
              // The dialog takes the focus, and gives it back to whatever had it
              // before: the trigger, not this button, which is about to go.
              triggerRef.current?.focus();
              onClose(false);
              actions.importFromGoogle();
            }}
          >
            Import font from Google…
          </button>
        </div>
      )}
    </section>
  );
}

interface FontMenuSectionProps {
  /** The row the keyboard is on, or null while a submenu has the keys. */
  activeRowKey: string | null;
  collapsed: boolean;
  entries: readonly Entry[];
  /** The names of the favorite rows; null when the menu has no favorites, and so no stars. */
  favoriteNames: ReadonlySet<string> | null;
  menuId: string;
  /** The row whose submenu is open, or null. */
  openRowKey: string | null;
  section: Section;
  /** The row of "All fonts" of the selected font, or null when it is not in the menu. */
  selectedEntryIndex: number | null;
  submenuId: string;
  onToggle: () => void;
}

/** A section of fonts: its header, and its rows or what it says when it has none. */
export function FontMenuSection({
  activeRowKey,
  collapsed,
  entries,
  favoriteNames,
  menuId,
  openRowKey,
  section,
  selectedEntryIndex,
  submenuId,
  onToggle,
}: FontMenuSectionProps) {
  const headerId = `${menuId}-${section.id}-header`;
  const bodyId = `${menuId}-${section.id}-body`;
  let body = null;
  if (!collapsed && section.entryIndexes.length === 0) {
    body = <div className="font-menu-section-empty">{section.emptyText}</div>;
  } else if (!collapsed) {
    body = section.entryIndexes.map((entryIndex) => {
      const entry = entries[entryIndex];
      const row = toMenuRow(section.id, entryIndex, entries);
      return (
        <FontMenuRow
          key={row.key}
          domId={getRowDomId(menuId, row, entries)}
          entry={entry}
          favorite={favoriteNames ? favoriteNames.has(fontMenuEntryName(entry)) : null}
          isActive={row.key === activeRowKey}
          isSelected={entryIndex === selectedEntryIndex}
          isSubmenuOpen={row.key === openRowKey}
          rowKey={row.key}
          submenuId={submenuId}
        />
      );
    });
  }
  return (
    <div
      aria-labelledby={headerId}
      className={collapsed ? 'font-menu-section collapsed' : 'font-menu-section expanded'}
      data-testid={`font-menu-section-${section.id}`}
      role="group"
    >
      <SectionHeader
        bodyId={bodyId}
        expanded={!collapsed}
        headerId={headerId}
        title={section.title}
        onToggle={onToggle}
      />
      {collapsed ? null : (
        <div id={bodyId} className="font-menu-section-body">
          {body}
        </div>
      )}
    </div>
  );
}
