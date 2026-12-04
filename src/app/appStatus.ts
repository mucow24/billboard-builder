import { create } from 'zustand';

import { downloadBlob } from '../editor/io/download';
import { onUpgradeBlockedChange } from '../editor/persistence/indexedDbEditorDatabase';
import {
  discardSetAside,
  listSetAside,
  readSetAside,
  type SetAsideRecord,
  type SetAsideSummary,
} from '../editor/persistence/setAsideStore';
import { getErrorMessage } from './errorUtils';

/**
 * What the app knows about the state of its storage, apart from the editor
 * and the library: a third Zustand store, read by the banner and by what
 * autosaves and prunes.
 */
/**
 * How the last autosave of the working copy went:
 * - `pending`: a change waits to be stored, or is being stored;
 * - `stored`: the canvas in the editor is stored in this browser;
 * - `failed`: the last write failed, for `reason`. It stays failed, through
 *   later changes, until a write succeeds.
 */
export type AutosaveStatus =
  | { state: 'pending' }
  | { state: 'stored' }
  | { state: 'failed'; reason: string };

export interface AppStatusState {
  /**
   * What was set aside because it could not be read (`setAsideStore`), oldest
   * first. Each is kept until the user discards it. Null until startup has
   * listed it, and when it could not be listed.
   */
  setAside: SetAsideSummary[] | null;
  /**
   * Storage failed when startup read the saved canvas: it may still be
   * stored, so nothing is autosaved over it this session.
   */
  workingCopyReadFailed: boolean;
  /**
   * The id of the set-aside record startup moved the saved canvas into this
   * session, because it could not be read; null when it read fine. Nothing is
   * autosaved this session while that record is kept: the canvas in the
   * editor is not one the user chose. Later sessions autosave as usual.
   */
  workingCopySetAsideThisSession: string | null;
  /** How the last autosave went (`src/app/autosave.ts`). */
  autosave: AutosaveStatus;
  /**
   * What the app's error surface shows (the alert at the top of the canvas):
   * the last failure the user should know of. Null when there is none. No
   * success takes it away: the user dismisses it, or starts another file,
   * font or library operation (`clearError`).
   */
  errorMessage: string | null;
  /**
   * An error nothing caught (a window `error` event), such as one thrown from
   * the canvas's drawing loop, which then stops: shown until the page reloads.
   */
  uncaughtError: string | null;
  /**
   * Opening the database waits for a tab of an older build to close
   * (`onUpgradeBlockedChange`). Storage goes on by itself once it has.
   */
  databaseUpgradeBlocked: boolean;
}

function createInitialState(): AppStatusState {
  return {
    setAside: null,
    workingCopyReadFailed: false,
    workingCopySetAsideThisSession: null,
    autosave: { state: 'pending' },
    errorMessage: null,
    uncaughtError: null,
    databaseUpgradeBlocked: false,
  };
}

export const useAppStatus = create<AppStatusState>(createInitialState);

onUpgradeBlockedChange((blocked) => useAppStatus.setState({ databaseUpgradeBlocked: blocked }));

/**
 * For tests: forgets the status, as if the app had just started; `state`
 * overrides it. Only this module knows the initial state.
 * @internal
 */
export function resetAppStatus(state: Partial<AppStatusState> = {}) {
  useAppStatus.setState({ ...createInitialState(), ...state });
}

/** Puts `message` on the app's error surface, in place of what it showed. */
export function reportError(message: string) {
  useAppStatus.setState({ errorMessage: message });
}

/**
 * Takes the message off the app's error surface: its Dismiss button, and each
 * file, font or library operation the user starts, as it begins, so that what
 * is shown is about what was tried last. Favorites and the set-aside banner
 * leave it alone: they do not touch what a file or library failure is about.
 */
export function clearError() {
  useAppStatus.setState({ errorMessage: null });
}

/**
 * A rejection handler that puts the failure on the app's error surface as
 * "`what`: <its message>", and logs it: the one way a promise's failure is
 * caught where nothing else handles it.
 */
export function reportFailure(what: string): (error: unknown) => void {
  return (error) => {
    console.error(`${what}.`, error);
    reportError(`${what}: ${getErrorMessage(error, 'Unknown error.')}`);
  };
}

/** Lists what is set aside again. A list that cannot be read leaves the last one known. */
export async function refreshSetAside(): Promise<void> {
  try {
    useAppStatus.setState({ setAside: await listSetAside() });
  } catch (error) {
    console.warn('What was set aside could not be listed.', error);
  }
}

/**
 * The set-aside record that keeps autosave off: the one startup moved the
 * saved canvas into this session, while it is kept (or while what is kept
 * cannot be listed). Null when there is none.
 */
export function selectAutosaveHeldBy(state: AppStatusState): string | null {
  const id = state.workingCopySetAsideThisSession;
  if (id === null) {
    return null;
  }
  return state.setAside === null || state.setAside.some((record) => record.id === id) ? id : null;
}

/**
 * Autosave is off for a session that could not read the saved canvas: when
 * storage failed (it may still be stored, and would be overwritten), and
 * while the record it was set aside into this session is kept. A working copy
 * set aside in an earlier session does not stop it.
 */
export function selectAutosaveEnabled(state: AppStatusState): boolean {
  return !state.workingCopyReadFailed && selectAutosaveHeldBy(state) === null;
}

/**
 * Everything stored was read at startup: the saved canvas could be read, the
 * set-aside list is known, and nothing is set aside. Stored uploaded fonts are
 * pruned only then: what cannot be read may be the only user of a font.
 */
export function selectAllStorageRead(state: AppStatusState): boolean {
  return !state.workingCopyReadFailed && state.setAside !== null && state.setAside.length === 0;
}

const FILE_LABELS: Record<SetAsideRecord['source'], string> = {
  'working-copy': 'canvas',
  favorites: 'favorites',
  'legacy-favorites': 'favorites',
  'favorite-fonts': 'favorite-fonts',
  'crashed-working-copy': 'canvas',
  'favorite-record': 'favorite',
  'favorite-font-record': 'favorite-font',
  'favorite-order-record': 'favorite-order',
};

/** The name of the file a set-aside record downloads as: JSON when it is JSON, text otherwise. */
export function setAsideFileName(record: SetAsideSummary, text: string): string {
  let extension = 'txt';
  try {
    JSON.parse(text);
    extension = 'json';
  } catch {
    // Not JSON: it downloads as it was stored, as text.
  }
  const stamp = record.at.slice(0, 19).replace(/:/g, '-');
  return `unreadable-${FILE_LABELS[record.source]}-${stamp}.${extension}`;
}

/** Downloads the set-aside record `id` exactly as it was stored. Rejects when it cannot be read. */
export async function downloadSetAsideRecord(id: string): Promise<void> {
  const record = await readSetAside(id);
  if (!record) {
    throw new Error('It is no longer stored.');
  }
  const text = typeof record.raw === 'string' ? record.raw : JSON.stringify(record.raw);
  downloadBlob(new Blob([text], { type: 'text/plain' }), setAsideFileName(record, text));
}

/** Deletes the set-aside record `id` for good, then lists what is left. */
export async function discardSetAsideRecord(id: string): Promise<void> {
  await discardSetAside(id);
  await refreshSetAside();
}
