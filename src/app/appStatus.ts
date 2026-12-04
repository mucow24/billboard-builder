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
   * Opening the database waits for a tab of an older build to close
   * (`onUpgradeBlockedChange`). Storage goes on by itself once it has.
   */
  databaseUpgradeBlocked: boolean;
}

function createInitialState(): AppStatusState {
  return { setAside: null, workingCopyReadFailed: false, databaseUpgradeBlocked: false };
}

export const useAppStatus = create<AppStatusState>(createInitialState);

onUpgradeBlockedChange((blocked) => useAppStatus.setState({ databaseUpgradeBlocked: blocked }));

/** Forgets the status, as if the app had just started; `state` overrides it. For tests. */
export function resetAppStatus(state: Partial<AppStatusState> = {}) {
  useAppStatus.setState({ ...createInitialState(), ...state });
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
