import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument, createRectangleItem } from '../editor/document/documentDefaults';
import { defaultFavoriteLibraryService } from '../editor/persistence/favoriteLibraryService';
import { freshIndexedDbPerTest } from '../test/fakeIndexedDb';
import { useFavoritesController } from './useFavoritesController';

const rectangle = createRectangleItem({ id: 'favorite-rectangle', x: 180, y: 240 });

function renderController(setErrorMessage = vi.fn()) {
  return renderHook(() =>
    useFavoritesController({
      applyTransaction: vi.fn(),
      availableFonts: [],
      document: { ...createDefaultProjectDocument(), nodes: [rectangle] },
      registerAvailableFont: vi.fn(),
      selectedNodeIds: [rectangle.id],
      setErrorMessage,
    }),
  );
}

describe('useFavoritesController', () => {
  freshIndexedDbPerTest();

  afterEach(() => {
    vi.restoreAllMocks();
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
