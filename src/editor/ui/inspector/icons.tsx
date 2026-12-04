/**
 * Drawings the inspector's lists and headings share. Each is decoration:
 * the button that holds it carries the name.
 */

/** The eight dots a list row is dragged by. */
export function GripIcon() {
  return (
    <svg viewBox="0 0 6 13" className="list-grip-icon" aria-hidden="true">
      <circle cx="1.5" cy="1.5" r="1" />
      <circle cx="4.5" cy="1.5" r="1" />
      <circle cx="1.5" cy="5" r="1" />
      <circle cx="4.5" cy="5" r="1" />
      <circle cx="1.5" cy="8.5" r="1" />
      <circle cx="4.5" cy="8.5" r="1" />
      <circle cx="1.5" cy="12" r="1" />
      <circle cx="4.5" cy="12" r="1" />
    </svg>
  );
}

/**
 * A padlock, its shackle shut or open. `mixed` adds a bar across the body,
 * for a selection of which only some items are locked.
 */
export function LockIcon({ mixed = false, shut }: { mixed?: boolean; shut: boolean }) {
  return (
    <svg viewBox="0 0 12 12" aria-hidden="true">
      <rect x="2.5" y="5.5" width="7" height="5" rx="1" />
      <path d={shut ? 'M4 5.5V4a2 2 0 0 1 4 0v1.5' : 'M4 5.5V4a2 2 0 0 1 4 0'} fill="none" />
      {mixed ? <path d="M4.5 8h3" /> : null}
    </svg>
  );
}

/** A cross, for a button that deletes its row. */
export function DeleteIcon() {
  return (
    <svg viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3 3l6 6M9 3l-6 6" />
    </svg>
  );
}
