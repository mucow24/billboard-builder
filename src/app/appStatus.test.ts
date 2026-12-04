import { describe, expect, it } from 'vitest';

import type { SetAsideSummary } from '../editor/persistence/setAsideStore';
import {
  selectAllStorageRead,
  selectAutosaveEnabled,
  setAsideFileName,
  type AppStatusState,
} from './appStatus';

function record(source: SetAsideSummary['source']): SetAsideSummary {
  return { id: 'r', source, at: '2026-12-03T10:05:09.123Z', reason: '', documentId: null };
}

function status(state: Partial<AppStatusState>): AppStatusState {
  return { setAside: [], workingCopyReadFailed: false, errorMessage: null, uncaughtError: null, ...state };
}

describe('appStatus', () => {
  it('turns autosave off while a working copy is set aside, or when the saved canvas could not be read', () => {
    expect(selectAutosaveEnabled(status({}))).toBe(true);
    expect(selectAutosaveEnabled(status({ setAside: null }))).toBe(true);
    expect(selectAutosaveEnabled(status({ setAside: [record('favorites')] }))).toBe(true);
    expect(selectAutosaveEnabled(status({ setAside: [record('working-copy')] }))).toBe(false);
    expect(selectAutosaveEnabled(status({ workingCopyReadFailed: true }))).toBe(false);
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
