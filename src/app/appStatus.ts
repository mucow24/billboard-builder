import { create } from 'zustand';

import { downloadBlob } from '../editor/io/download';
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
   * What the app's error surface shows (the alert at the top of the canvas):
   * the last failure the user should know of. Null when there is none.
   */
  errorMessage: string | null;
  /**
   * An error nothing caught (a window `error` event), such as one thrown from
   * the canvas's drawing loop, which then stops: shown until the page reloads.
   */
  uncaughtError: string | null;
}

function createInitialState(): AppStatusState {
  return { setAside: null, workingCopyReadFailed: false, errorMessage: null, uncaughtError: null };
}

export const useAppStatus = create<AppStatusState>(createInitialState);

/** Forgets the status, as if the app had just started; `state` overrides it. For tests. */
export function resetAppStatus(state: Partial<AppStatusState> = {}) {
  useAppStatus.setState({ ...createInitialState(), ...state });
}

/** Puts `message` on the app's error surface, or clears it with null. */
export function setErrorMessage(message: string | null) {
  useAppStatus.setState({ errorMessage: message });
}

/**
 * A rejection handler that puts the failure on the app's error surface as
 * "`what`: <its message>", and logs it: the one way a promise's failure is
 * caught where nothing else handles it.
 */
export function reportFailure(what: string): (error: unknown) => void {
  return (error) => {
    console.error(`${what}.`, error);
    setErrorMessage(`${what}: ${getErrorMessage(error, 'Unknown error.')}`);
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
 * Autosave is off while a working copy is set aside (it is kept until
 * Discard, and the session works on a canvas the user did not choose), and
 * for a session that could not read the saved canvas at all.
 */
export function selectAutosaveEnabled(state: AppStatusState): boolean {
  return (
    !state.workingCopyReadFailed &&
    !(state.setAside ?? []).some((record) => record.source === 'working-copy')
  );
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
