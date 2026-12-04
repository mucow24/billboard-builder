import { act, renderHook, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { createRectangleItem } from '../document/documentDefaults';
import { defaultFavoriteLibraryService } from '../persistence/favoriteLibraryService';
import { CANVAS_STORE_NAME, runTransaction } from '../persistence/indexedDbEditorDatabase';
import { freshIndexedDbPerTest } from '../../test/fakeIndexedDb';
import { putInEditor } from '../../test/renderInspector';
import { useFavoritesUnderTest } from '../../test/editorView';
import { clearError, resetAppStatus, selectAllStorageRead, useAppStatus } from './appStatus';
import { resetFavorites } from './favorites';

const rectangle = createRectangleItem({ id: 'favorite-rectangle', x: 180, y: 240 });

/** Reads the favorites as the editor does, with `rectangle` on the canvas and selected. */
function renderController(options: { strict?: boolean } = {}) {
  putInEditor({ nodes: [rectangle], selectedNodeIds: [rectangle.id] });
  return renderHook(() => useFavoritesUnderTest(), options.strict ? { wrapper: StrictMode } : undefined);
}

describe('favorites', () => {
  beforeEach(() => resetFavorites());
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
    const { result } = renderController({ strict: true });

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
    renderController();

    await waitFor(() =>
      expect(useAppStatus.getState().errorMessage).toBe(
        'Favorites that could not be read could not be set aside: Quota exceeded.',
      ),
    );
    expect(window.localStorage.getItem('billboard-builder:favorites:v1')).toBe('{oops');
    window.localStorage.clear();
  });

  it('refuses changes after the favorites failed to load, and keeps saying so', async () => {
    vi.spyOn(defaultFavoriteLibraryService, 'load').mockRejectedValue(new Error('Quota exceeded.'));
    const save = vi.spyOn(defaultFavoriteLibraryService, 'save');
    const { result } = renderController();
    await waitFor(() => expect(result.current.favoritesReady).toBe(true));
    const loadError = 'Failed to load favorites library: Quota exceeded.';
    expect(useAppStatus.getState().errorMessage).toBe(loadError);
    // Dismissed: the refused change says it again.
    clearError();

    let saved = true;
    await act(async () => {
      saved = await result.current.saveSelectionAsFavorite();
    });

    // A one-item order written now would replace the stored one, never read.
    expect(saved).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(useAppStatus.getState().errorMessage).toBe(loadError);
    expect(result.current.favorites).toEqual([]);
  });
});
