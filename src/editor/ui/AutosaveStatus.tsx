/**
 * Where the canvas stands with autosave: `off` for a session that could not
 * read the canvas stored before it, else how the last write went.
 */
export type AutosaveIndicatorState = 'off' | 'pending' | 'stored' | 'failed';

// "Stored", never "Saved": saving means the library (Canvas > Save).
const TEXT: Record<AutosaveIndicatorState, { text: string; title: string }> = {
  off: {
    text: 'Not stored in this browser',
    title: 'Autosave is off this session: the canvas stored in this browser before it could not be read.',
  },
  pending: {
    text: 'Storing in this browser…',
    title: 'Changes are being stored in this browser, so they survive a reload.',
  },
  stored: {
    text: 'Stored in this browser',
    title: 'The canvas, unsaved changes included, is stored in this browser and survives a reload.',
  },
  failed: {
    text: 'Not stored in this browser',
    title: 'The last changes could not be stored in this browser: save the canvas to JSON to keep them.',
  },
};

/** Beside the canvas name: whether the canvas is stored in this browser. */
export function AutosaveStatus({ state }: { state: AutosaveIndicatorState }) {
  const { text, title } = TEXT[state];
  return (
    <span
      className={`top-toolbar-autosave top-toolbar-autosave-${state}`}
      data-testid="autosave-status"
      data-state={state}
      title={title}
    >
      {text}
    </span>
  );
}
