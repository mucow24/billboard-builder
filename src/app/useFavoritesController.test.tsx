import { act, renderHook, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument, createRectangleItem } from '../editor/document/documentDefaults';
import { defaultFavoriteLibraryService } from '../editor/persistence/favoriteLibraryService';
import { CANVAS_STORE_NAME, runTransaction } from '../editor/persistence/indexedDbEditorDatabase';
import { freshIndexedDbPerTest } from '../test/fakeIndexedDb';
import { resetAppStatus, selectAllStorageRead, useAppStatus } from './appStatus';
import { useFavoritesController } from './useFavoritesController';

const rectangle = createRectangleItem({ id: 'favorite-rectangle', x: 180, y: 240 });

function renderController(setErrorMessage = vi.fn(), options: { strict?: boolean } = {}) {
  return renderHook(
    () =>
      useFavoritesController({
        applyTransaction: vi.fn(),
        availableFonts: [],
        document: { ...createDefaultProjectDocument(), nodes: [rectangle] },
        registerAvailableFont: vi.fn(),
        selectedNodeIds: [rectangle.id],
        setErrorMessage,
      }),
    options.strict ? { wrapper: StrictMode } : undefined,
  );
}

describe('useFavoritesController', () => {
  freshIndexedDbPerTest();

  afterEach(() => {
    vi.restoreAllMocks();
    resetAppStatus();
  });

  it('lists what it set aside before the favorites count as read, under StrictMode too', async () => {
    // StrictMode's first mount reads, and sets this aside, then is cancelled:
    // the mount that is kept finds nothing left to set aside.
    await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
      store.put({ version: 1, id: 'broken' }, 'favorite:broken');
    });
    // Startup listed what was set aside before the favorites were read.
    resetAppStatus({ setAside: [] });
    const { result } = renderController(vi.fn(), { strict: true });

    await waitFor(() => expect(result.current.favoritesReady).toBe(true));

    // Read once they count as read: uploaded fonts are pruned only when this is true.
    expect(useAppStatus.getState().setAside).toEqual([
      expect.objectContaining({ source: 'favorite-record' }),
    ]);
    expect(selectAllStorageRead(useAppStatus.getState())).toBe(false);
  });

  it("says so on screen when an older build's payload it cannot read cannot be set aside", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.localStorage.setItem('billboard-builder:favorites:v1', '{oops');
    vi.spyOn(defaultFavoriteLibraryService, 'setAside').mockRejectedValue(new Error('Quota exceeded.'));
    const setErrorMessage = vi.fn();

    renderController(setErrorMessage);

    await waitFor(() =>
      expect(setErrorMessage).toHaveBeenCalledWith(
        'Favorites that could not be read could not be set aside: Quota exceeded.',
      ),
    );
    expect(window.localStorage.getItem('billboard-builder:favorites:v1')).toBe('{oops');
    window.localStorage.clear();
  });

  it('refuses changes after the favorites failed to load, and keeps saying so', async () => {
    vi.spyOn(defaultFavoriteLibraryService, 'load').mockRejectedValue(new Error('Quota exceeded.'));
    const save = vi.spyOn(defaultFavoriteLibraryService, 'save');
    const setErrorMessage = vi.fn();
    const { result } = renderController(setErrorMessage);
    await waitFor(() => expect(result.current.favoritesReady).toBe(true));
    const loadError = 'Failed to load favorites library: Quota exceeded.';
    expect(setErrorMessage).toHaveBeenLastCalledWith(loadError);

    let saved = true;
    await act(async () => {
      saved = await result.current.saveSelectionAsFavorite();
    });

    // A one-item order written now would replace the stored one, never read.
    expect(saved).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(setErrorMessage).not.toHaveBeenCalledWith(null);
    expect(setErrorMessage).toHaveBeenLastCalledWith(loadError);
    expect(result.current.favorites).toEqual([]);
  });
});
