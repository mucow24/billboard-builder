import { create } from 'zustand';

import { downloadBlob } from '../io/download';
import { onUpgradeBlockedChange } from '../persistence/indexedDbEditorDatabase';
import { onUploadedFontSetAside } from '../persistence/uploadedFontPersistenceService';
import {
  discardSetAside,
  listSetAside,
  readSetAside,
  type SetAsideRecord,
  type SetAsideSummary,
} from '../persistence/setAsideStore';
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
  /** How the last autosave went (`autosave.ts`). */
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
  /** How many exports wait for fonts of the document still loading (`waitForDocumentFonts`). */
  exportsWaitingForFonts: number;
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
    exportsWaitingForFonts: 0,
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

// An imported font that cannot be read is set aside whenever it is read: when
// a canvas, a favorite or an export needs it, or by the prune.
onUploadedFontSetAside(() => {
  refreshSetAside().catch(reportFailure('Failed to list what was set aside'));
});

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
 * What the top bar says beside the canvas name: `off` in a session that may
 * not autosave, else how the last write went.
 */
export function selectAutosaveIndicator(state: AppStatusState): AutosaveStatus['state'] | 'off' {
  return selectAutosaveEnabled(state) ? state.autosave.state : 'off';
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
  'uploaded-font-record': 'imported-font',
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

function isArrayBuffer(value: unknown): value is ArrayBuffer {
  // Not instanceof: a buffer read from IndexedDB may come from another realm.
  return Object.prototype.toString.call(value) === '[object ArrayBuffer]';
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  // In chunks: one call with every byte of a font as an argument overflows the stack.
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
}

/**
 * A set-aside value as the text it downloads as: a string as it is, anything
 * else as JSON, with the bytes of a buffer (an imported font's file), which
 * JSON would write as `{}`, as `{ "base64": ... }`.
 */
export function setAsideText(raw: unknown): string {
  if (typeof raw === 'string') {
    return raw;
  }
  return JSON.stringify(raw, (_key, value: unknown) =>
    isArrayBuffer(value) ? { base64: toBase64(value) } : value,
  );
}

/** Downloads the set-aside record `id` exactly as it was stored. Rejects when it cannot be read. */
export async function downloadSetAsideRecord(id: string): Promise<void> {
  const record = await readSetAside(id);
  if (!record) {
    throw new Error('It is no longer stored.');
  }
  const text = setAsideText(record.raw);
  downloadBlob(new Blob([text], { type: 'text/plain' }), setAsideFileName(record, text));
}

/** Deletes the set-aside record `id` for good, then lists what is left. */
export async function discardSetAsideRecord(id: string): Promise<void> {
  await discardSetAside(id);
  await refreshSetAside();
}
