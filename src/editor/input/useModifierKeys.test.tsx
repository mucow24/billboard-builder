import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useModifierKeys } from './useModifierKeys';

describe('useModifierKeys', () => {
  it('tracks Alt from key-down to key-up and ignores other keys', () => {
    const { result } = renderHook(() => useModifierKeys());

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', shiftKey: true }));
    });
    expect(result.current.modifierKeys.altKey).toBe(false);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true }));
    });
    expect(result.current.modifierKeys.altKey).toBe(true);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' }));
    });
    expect(result.current.modifierKeys.altKey).toBe(false);
  });

  it('releases Alt and calls the latest onBlur when the window loses focus', () => {
    const first = vi.fn();
    const latest = vi.fn();
    const { result, rerender } = renderHook(({ onBlur }) => useModifierKeys({ onBlur }), {
      initialProps: { onBlur: first },
    });
    rerender({ onBlur: latest });

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true }));
    });
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });

    expect(result.current.modifierKeys.altKey).toBe(false);
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledTimes(1);
  });
});
