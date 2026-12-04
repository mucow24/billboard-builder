import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useDevicePixelRatio } from './useDevicePixelRatio';

// A stand-in for matchMedia's resolution queries: each query holds its
// listeners, and `changeRatio` tells the queries for the old ratio.
let ratio = 1;
let queries: Array<{ media: string; listeners: Set<() => void> }> = [];

function changeRatio(next: number) {
  const old = queries.filter((query) => query.media === `(resolution: ${ratio}dppx)`);
  ratio = next;
  for (const query of old) for (const listener of [...query.listeners]) listener();
}

describe('useDevicePixelRatio', () => {
  beforeEach(() => {
    ratio = 1;
    queries = [];
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => ratio });
    vi.stubGlobal('matchMedia', (media: string) => {
      const query = { media, listeners: new Set<() => void>() };
      queries.push(query);
      return {
        media,
        addEventListener: (_type: string, listener: () => void) => query.listeners.add(listener),
        removeEventListener: (_type: string, listener: () => void) => query.listeners.delete(listener),
      };
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('follows the ratio through successive changes', () => {
    const { result } = renderHook(() => useDevicePixelRatio());
    expect(result.current).toBe(1);

    act(() => changeRatio(2));
    expect(result.current).toBe(2);

    act(() => changeRatio(1.25));
    expect(result.current).toBe(1.25);
  });

  it('reads the ratio again when the window is resized', () => {
    const { result } = renderHook(() => useDevicePixelRatio());
    ratio = 1.5;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(result.current).toBe(1.5);
  });

  it('keeps its query through resizes that leave the ratio alone', () => {
    renderHook(() => useDevicePixelRatio());
    expect(queries).toHaveLength(1);
    act(() => {
      window.dispatchEvent(new Event('resize'));
      window.dispatchEvent(new Event('resize'));
    });
    expect(queries).toHaveLength(1);
    expect(queries[0].listeners.size).toBe(1);
  });

  it('stops listening when unmounted', () => {
    const { unmount } = renderHook(() => useDevicePixelRatio());
    unmount();
    expect(queries.every((query) => query.listeners.size === 0)).toBe(true);
  });
});
