import { describe, expect, it, vi } from 'vitest';

import {
  CANVAS_STORE_NAME,
  EDITOR_DATABASE_NAME,
  UPLOADED_FONT_STORE_NAME,
  runTransaction,
} from '../persistence/indexedDbEditorDatabase';
import type { SetAsideSummary } from '../persistence/setAsideStore';
import { defaultUploadedFontPersistenceService } from '../persistence/uploadedFontPersistenceService';
import { createDatabase, freshIndexedDbPerTest } from '../../test/fakeIndexedDb';
import {
  resetAppStatus,
  selectAllStorageRead,
  selectAutosaveEnabled,
  selectAutosaveHeldBy,
  setAsideFileName,
  setAsideText,
  useAppStatus,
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
    databaseUpgradeBlocked: false,
    exportWaitingForFonts: false,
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
    expect(setAsideFileName(record('favorite-record'), '{"version":1}')).toBe(
      'unreadable-favorite-2026-12-03T10-05-09.json',
    );
    expect(setAsideFileName(record('favorite-font-record'), '{"version":7}')).toBe(
      'unreadable-favorite-font-2026-12-03T10-05-09.json',
    );
    expect(setAsideFileName(record('favorite-order-record'), 'not an order')).toBe(
      'unreadable-favorite-order-2026-12-03T10-05-09.txt',
    );
    expect(setAsideFileName(record('uploaded-font-record'), '{"sourceName":"A.ttf"}')).toBe(
      'unreadable-imported-font-2026-12-03T10-05-09.json',
    );
  });

  it('downloads a value as it was stored: a string as it is, anything else as JSON, with its bytes', () => {
    expect(setAsideText('{oops')).toBe('{oops');
    expect(setAsideText({ version: 7 })).toBe('{"version":7}');
    // An imported font's file, which JSON would write as {}.
    expect(JSON.parse(setAsideText({ sourceName: 'A.ttf', bytes: new Uint8Array([104, 105]).buffer }))).toEqual({
      sourceName: 'A.ttf',
      bytes: { base64: 'aGk=' },
    });
  });
});

describe('an imported font set aside', () => {
  // Real timers: fake-indexeddb completes requests on macrotasks.
  freshIndexedDbPerTest();

  it('is listed once it has been set aside, wherever it was read', async () => {
    await runTransaction(UPLOADED_FONT_STORE_NAME, 'readwrite', (store) => {
      store.put({ sourceName: 'A.ttf' }, 'uploaded:A.ttf');
    });
    resetAppStatus({ setAside: [] });

    await defaultUploadedFontPersistenceService.loadByReferences([
      { family: 'A', sourceName: 'A.ttf', kind: 'uploaded' },
    ]);

    await vi.waitFor(() =>
      expect(useAppStatus.getState().setAside).toEqual([
        expect.objectContaining({ source: 'uploaded-font-record', name: 'A.ttf' }),
      ]),
    );
    resetAppStatus();
  });
});

describe('databaseUpgradeBlocked', () => {
  // Real timers: fake-indexeddb completes requests on macrotasks.
  freshIndexedDbPerTest();

  it('is set while a tab of an older build blocks the upgrade, and cleared once it closes', async () => {
    resetAppStatus();
    await createDatabase(EDITOR_DATABASE_NAME, 2, [CANVAS_STORE_NAME]);
    const olderTab = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open(EDITOR_DATABASE_NAME, 2);
      request.onsuccess = () => resolve(request.result);
    });

    const read = runTransaction(CANVAS_STORE_NAME, 'readonly', (store) => store.get('current'));
    await vi.waitFor(() => expect(useAppStatus.getState().databaseUpgradeBlocked).toBe(true));

    olderTab.close();
    await read;
    expect(useAppStatus.getState().databaseUpgradeBlocked).toBe(false);
  });
});
