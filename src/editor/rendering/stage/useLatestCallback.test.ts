import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useLatestCallback } from './useLatestCallback';

describe('useLatestCallback', () => {
  it('keeps one identity across renders and always calls the newest callback (#112)', () => {
    const first = vi.fn((value: number) => value + 1);
    const second = vi.fn((value: number) => value + 2);
    const { result, rerender } = renderHook(({ callback }) => useLatestCallback(callback), {
      initialProps: { callback: first },
    });
    const stable = result.current;

    rerender({ callback: second });

    expect(result.current).toBe(stable);
    // A caller still holding the first render's function reaches the newest
    // callback, as the Pixi scene does in the moment before it re-renders.
    expect(stable(1)).toBe(3);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(1);
  });
});
