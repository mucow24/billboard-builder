import type { ReactNode } from 'react';

import { ToolbarIcon } from './ToolbarPrimitives';

/**
 * Where the canvas stands with autosave: `off` for a session that could not
 * read the canvas stored before it, else how the last write went.
 */
export type AutosaveIndicatorState = 'off' | 'pending' | 'stored' | 'failed';

/** A browser window: what the canvas is stored in. */
const WINDOW = <><rect x="2.5" y="3.5" width="15" height="13" rx="2" /><path d="M2.5 7.5h15" /></>;

// "Stored", never "Saved": saving means the library (Canvas > Save).
// A state shown in red names its class here, whole, so the CSS check finds it.
// While all is well the state is an icon, its words its name and tooltip; a
// failure keeps short words on show, in red, so it cannot be missed, the
// whole sentence its name (its banner or alert, and its tooltip, say the
// rest). Short, so the toolbar fits a 1280 px window.
const TEXT: Record<
  AutosaveIndicatorState,
  { text: string; title: string; className?: string; icon?: ReactNode; shown?: string }
> = {
  off: {
    text: 'Not stored in this browser',
    shown: 'Not stored',
    title: 'Autosave is off this session: the canvas stored in this browser before it could not be read.',
    className: 'top-toolbar-autosave-off',
  },
  pending: {
    text: 'Storing in this browser…',
    title: 'Storing in this browser… Changes are being stored, so they survive a reload.',
    icon: <>{WINDOW}<path d="M7 12h.01M10 12h.01M13 12h.01" /></>,
  },
  stored: {
    text: 'Stored in this browser',
    title: 'Stored in this browser. The canvas, unsaved changes included, survives a reload.',
    icon: <>{WINDOW}<path d="M7.5 12l2 2 3.5-3.5" /></>,
  },
  failed: {
    text: 'Not stored in this browser',
    shown: 'Not stored',
    title: 'The last changes could not be stored in this browser: save the canvas to JSON to keep them.',
    className: 'top-toolbar-autosave-failed',
  },
};

/** Beside the canvas name: whether the canvas is stored in this browser. */
export function AutosaveStatus({ state }: { state: AutosaveIndicatorState }) {
  const { text, title, className, icon, shown } = TEXT[state];
  return (
    <span
      className={className ? `top-toolbar-autosave ${className}` : 'top-toolbar-autosave'}
      data-testid="autosave-status"
      data-state={state}
      title={title}
      role={icon ? 'img' : undefined}
      aria-label={icon ? text : undefined}
    >
      {icon ? <ToolbarIcon>{icon}</ToolbarIcon> : null}
      {shown ? (
        <>
          {shown}
          <span className="sr-only">{text.slice(shown.length)}</span>
        </>
      ) : null}
    </span>
  );
}
