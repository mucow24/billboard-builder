import type { RefObject } from 'react';

interface FontMenuFilterFieldProps {
  activeDescendantId: string | undefined;
  id: string;
  /** The filter's text, its field and what changes it (`useFontMenuFilter`). */
  state: { filter: string; inputRef: RefObject<HTMLInputElement | null>; change: (filter: string) => void };
}

/** The field at the top of the font menu: it has the focus when the menu opens. */
export function FontMenuFilterField({ activeDescendantId, id, state }: FontMenuFilterFieldProps) {
  return (
    <input
      ref={state.inputRef}
      id={id}
      type="text"
      className="font-menu-filter"
      aria-label="Search fonts"
      aria-activedescendant={activeDescendantId}
      autoComplete="off"
      placeholder="Search fonts"
      spellCheck={false}
      value={state.filter}
      onChange={(event) => state.change(event.target.value)}
    />
  );
}

/** What the menu says when the filter matches no font. */
export function FontMenuNoMatch({ filter }: { filter: string }) {
  return (
    <p className="font-menu-no-match" role="status">
      No fonts match “{filter.trim()}”.
    </p>
  );
}
