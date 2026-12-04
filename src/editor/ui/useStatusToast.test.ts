import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useStatusToast } from './useStatusToast';

describe('useStatusToast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows a message, starts fading it after 730 ms, and takes it away at 1450 ms', () => {
    const { result } = renderHook(() => useStatusToast());

    act(() => result.current.show('Added to favorites'));
    expect(result.current).toMatchObject({ message: 'Added to favorites', fading: false });

    act(() => {
      vi.advanceTimersByTime(729);
    });
    expect(result.current.fading).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toMatchObject({ message: 'Added to favorites', fading: true });

    act(() => {
      vi.advanceTimersByTime(719);
    });
    expect(result.current.message).toBe('Added to favorites');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toMatchObject({ message: null, fading: false });
  });

  it('starts over when shown again while fading', () => {
    const { result } = renderHook(() => useStatusToast());
    act(() => result.current.show('Added to favorites'));
    act(() => {
      vi.advanceTimersByTime(730);
    });

    act(() => result.current.show('Added to favorites'));
    expect(result.current).toMatchObject({ message: 'Added to favorites', fading: false });

    act(() => {
      vi.advanceTimersByTime(729);
    });
    expect(result.current.fading).toBe(false);

    act(() => {
      vi.advanceTimersByTime(721);
    });
    expect(result.current.message).toBeNull();
  });

  it('leaves no timer running once unmounted', () => {
    const { result, unmount } = renderHook(() => useStatusToast());
    act(() => result.current.show('Copied to clipboard'));

    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });
});
