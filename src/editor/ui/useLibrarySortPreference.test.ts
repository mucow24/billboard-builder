import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LIBRARY_SORT_STORAGE_KEY,
  loadLibrarySortPreference,
  useLibrarySortPreference,
} from './useLibrarySortPreference';

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('useLibrarySortPreference', () => {
  it('starts with the last opened first', () => {
    const { result } = renderHook(() => useLibrarySortPreference());

    expect(result.current.field).toBe('opened');
    expect(result.current.direction).toBe('desc');
  });

  it('starts a newly picked field in its usual order, and reverses it', () => {
    const { result } = renderHook(() => useLibrarySortPreference());

    act(() => result.current.setField('name'));
    expect(result.current).toMatchObject({ field: 'name', direction: 'asc' });

    act(() => result.current.reverse());
    expect(result.current).toMatchObject({ field: 'name', direction: 'desc' });

    act(() => result.current.setField('created'));
    expect(result.current).toMatchObject({ field: 'created', direction: 'desc' });
  });

  it('remembers the choice for the next time', () => {
    const first = renderHook(() => useLibrarySortPreference());
    act(() => first.result.current.setField('created'));
    act(() => first.result.current.reverse());
    first.unmount();

    const second = renderHook(() => useLibrarySortPreference());
    expect(second.result.current).toMatchObject({ field: 'created', direction: 'asc' });
  });

  it('falls back to the default when the stored choice cannot be read', () => {
    window.localStorage.setItem(LIBRARY_SORT_STORAGE_KEY, '{"version":1,"field":"colour","direction":"asc"}');
    expect(loadLibrarySortPreference()).toEqual({ field: 'opened', direction: 'desc' });

    window.localStorage.setItem(LIBRARY_SORT_STORAGE_KEY, 'not json');
    expect(loadLibrarySortPreference()).toEqual({ field: 'opened', direction: 'desc' });
  });

  it('still sorts when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { result } = renderHook(() => useLibrarySortPreference());

    act(() => result.current.setField('name'));
    expect(result.current).toMatchObject({ field: 'name', direction: 'asc' });
  });
});
