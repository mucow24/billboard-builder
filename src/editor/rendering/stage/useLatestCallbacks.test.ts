import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useLatestCallbacks } from './useLatestCallbacks';

describe('useLatestCallbacks', () => {
  it('keeps one object and one function per key, each calling the newest callback (#112)', () => {
    const first = vi.fn((value: number) => value + 1);
    const second = vi.fn((value: number) => value + 2);
    const { result, rerender } = renderHook(({ callbacks }) => useLatestCallbacks(callbacks), {
      initialProps: { callbacks: { add: first, name: (): string => 'first' } },
    });
    const stable = result.current;
    const { add, name } = stable;

    rerender({ callbacks: { add: second, name: () => 'second' } });

    expect(result.current).toBe(stable);
    expect(result.current.add).toBe(add);
    // A caller still holding the first render's functions reaches the newest
    // callbacks, as the Pixi scene does in the moment before it re-renders.
    expect(add(1)).toBe(3);
    expect(name()).toBe('second');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(1);
  });
});
