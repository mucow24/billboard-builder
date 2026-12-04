import { describe, expect, it } from 'vitest';

import type { SetAsideSummary } from '../editor/persistence/setAsideStore';
import {
  selectAllStorageRead,
  selectAutosaveEnabled,
  selectAutosaveHeldBy,
  setAsideFileName,
  type AppStatusState,
} from './appStatus';

function record(source: SetAsideSummary['source']): SetAsideSummary {
  return { id: 'r', source, at: '2026-12-03T10:05:09.123Z', reason: '', documentId: null };
}

function status(state: Partial<AppStatusState>): AppStatusState {
  return {
    setAside: [],
    workingCopyReadFailed: false,
    workingCopySetAsideThisSession: null,
    autosave: { state: 'stored' },
    errorMessage: null,
    uncaughtError: null,
    ...state,
  };
}

describe('appStatus', () => {
  it('turns autosave off for the session that could not read the saved canvas', () => {
    expect(selectAutosaveEnabled(status({}))).toBe(true);
    expect(selectAutosaveEnabled(status({ setAside: null }))).toBe(true);
    expect(selectAutosaveEnabled(status({ setAside: [record('favorites')] }))).toBe(true);
    expect(selectAutosaveEnabled(status({ workingCopyReadFailed: true }))).toBe(false);
    // Set aside this session: off while its record is kept, or cannot be listed.
    const setAsideNow = { workingCopySetAsideThisSession: 'r' };
    expect(selectAutosaveEnabled(status({ ...setAsideNow, setAside: [record('working-copy')] }))).toBe(false);
    expect(selectAutosaveEnabled(status({ ...setAsideNow, setAside: null }))).toBe(false);
    expect(selectAutosaveEnabled(status({ ...setAsideNow, setAside: [] }))).toBe(true);
  });

  it('autosaves while a working copy set aside in an earlier session is kept', () => {
    expect(selectAutosaveEnabled(status({ setAside: [record('working-copy')] }))).toBe(true);
    expect(selectAutosaveHeldBy(status({ setAside: [record('working-copy')] }))).toBeNull();
    expect(
      selectAutosaveHeldBy(status({ workingCopySetAsideThisSession: 'r', setAside: [record('working-copy')] })),
    ).toBe('r');
  });

  it('counts storage as read only when the set-aside list is known and empty', () => {
    expect(selectAllStorageRead(status({}))).toBe(true);
    expect(selectAllStorageRead(status({ setAside: null }))).toBe(false);
    expect(selectAllStorageRead(status({ setAside: [record('favorite-fonts')] }))).toBe(false);
    expect(selectAllStorageRead(status({ workingCopyReadFailed: true }))).toBe(false);
  });

  it('names the download by what it held and when it was set aside, as JSON only when it is JSON', () => {
    expect(setAsideFileName(record('working-copy'), '{"nodes":"no"}')).toBe(
      'unreadable-canvas-2026-12-03T10-05-09.json',
    );
    expect(setAsideFileName(record('legacy-favorites'), '{oops')).toBe(
      'unreadable-favorites-2026-12-03T10-05-09.txt',
    );
  });
});
