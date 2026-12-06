import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { downloadBlob } from '../editor/io/download';
import { CANVAS_STORE_NAME, runTransaction } from '../editor/persistence/indexedDbEditorDatabase';
import { listSetAside, putSetAsideRecord } from '../editor/persistence/setAsideStore';
import { freshIndexedDbPerTest } from '../test/fakeIndexedDb';
import { resetAppStatus, useAppStatus } from '../editor/actions/appStatus';
import { useSetAside } from './useSetAside';

vi.mock(import('../editor/io/download'), () => ({ downloadBlob: vi.fn(), downloadUrl: vi.fn() }));

/** Sets aside `raw` as a favorite that could not be read; resolves to its id. */
async function setAsideFavorite(raw: string): Promise<string> {
  let id = '';
  await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
    id = putSetAsideRecord(store, { source: 'favorite-record', raw, reason: 'unreadable', documentId: null }).id;
  });
  return id;
}

function errorMessage() {
  return useAppStatus.getState().errorMessage;
}

describe('useSetAside', () => {
  freshIndexedDbPerTest();

  beforeEach(() => {
    vi.mocked(downloadBlob).mockReset();
    resetAppStatus({ setAside: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('downloads a record as it was stored', async () => {
    const id = await setAsideFavorite('{oops');
    const { result } = renderHook(() => useSetAside());

    await result.current.download(id);

    expect(vi.mocked(downloadBlob)).toHaveBeenCalledOnce();
    const [blob, fileName] = vi.mocked(downloadBlob).mock.calls[0];
    expect(await blob.text()).toBe('{oops');
    expect(fileName).toMatch(/^unreadable-favorite-.*\.txt$/);
    expect(errorMessage()).toBeNull();
  });

  it('says why when the record is no longer stored', async () => {
    const { result } = renderHook(() => useSetAside());

    await result.current.download('gone');

    expect(vi.mocked(downloadBlob)).not.toHaveBeenCalled();
    expect(errorMessage()).toBe('Failed to download it: It is no longer stored.');
  });

  it('discards a record for good and lists what is left', async () => {
    const id = await setAsideFavorite('{oops');
    const { result } = renderHook(() => useSetAside());

    await act(() => result.current.discard(id));

    await expect(listSetAside()).resolves.toEqual([]);
    expect(useAppStatus.getState().setAside).toEqual([]);
  });

  it('says why when the record cannot be discarded, and keeps it', async () => {
    const id = await setAsideFavorite('{oops');
    // The delete fails. (A browser's DOMException is an Error; jsdom's is
    // not, so the failure is thrown as an Error with the browser's name.)
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(() => {
      throw Object.assign(new Error('disk full'), { name: 'UnknownError' });
    });
    const { result } = renderHook(() => useSetAside());

    await act(() => result.current.discard(id));

    expect(errorMessage()).toBe('Failed to discard it: disk full');
    await expect(listSetAside()).resolves.toHaveLength(1);
  });
});
