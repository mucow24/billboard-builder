import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { downloadBlob } from '../editor/io/download';
import { CANVAS_STORE_NAME, runTransaction } from '../editor/persistence/indexedDbEditorDatabase';
import { discardSetAside, listSetAside, putSetAsideRecord } from '../editor/persistence/setAsideStore';
import { freshIndexedDbPerTest } from '../test/fakeIndexedDb';
import { resetAppStatus, useAppStatus } from '../editor/actions/appStatus';
import { useSetAside } from './useSetAside';

vi.mock(import('../editor/io/download'), () => ({ downloadBlob: vi.fn(), downloadUrl: vi.fn() }));
vi.mock(import('../editor/persistence/setAsideStore'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, discardSetAside: vi.fn(actual.discardSetAside) };
});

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

    await result.current.discard(id);

    await expect(listSetAside()).resolves.toEqual([]);
    expect(useAppStatus.getState().setAside).toEqual([]);
  });

  it('says why when the record cannot be discarded, and keeps it', async () => {
    const id = await setAsideFavorite('{oops');
    vi.mocked(discardSetAside).mockRejectedValueOnce(new Error('disk full'));
    const { result } = renderHook(() => useSetAside());

    await result.current.discard(id);

    expect(errorMessage()).toBe('Failed to discard it: disk full');
    await expect(listSetAside()).resolves.toHaveLength(1);
  });
});
