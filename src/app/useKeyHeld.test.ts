import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useKeyHeld } from './useKeyHeld';

function fireKeyDown(key: string, options: Partial<KeyboardEventInit> = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, ...options });
  window.dispatchEvent(event);
  return event;
}

function fireKeyUp(key: string) {
  const event = new KeyboardEvent('keyup', { key, bubbles: true });
  window.dispatchEvent(event);
  return event;
}

describe('useKeyHeld', () => {
  describe('spacebar', () => {
    it('returns false initially', () => {
      const { result } = renderHook(() => useKeyHeld(' '));
      expect(result.current).toBe(false);
    });

    it('returns true while space is held down', () => {
      const { result } = renderHook(() => useKeyHeld(' '));
      act(() => { fireKeyDown(' '); });
      expect(result.current).toBe(true);
    });

    it('returns false after space is released', () => {
      const { result } = renderHook(() => useKeyHeld(' '));
      act(() => { fireKeyDown(' '); });
      act(() => { fireKeyUp(' '); });
      expect(result.current).toBe(false);
    });

    it('ignores repeat events', () => {
      const { result } = renderHook(() => useKeyHeld(' '));
      act(() => { fireKeyDown(' '); });
      expect(result.current).toBe(true);
      act(() => { fireKeyDown(' ', { repeat: true }); });
      expect(result.current).toBe(true);
    });

    it('ignores space when target is an input element', () => {
      const { result } = renderHook(() => useKeyHeld(' '));
      const input = document.createElement('input');
      document.body.appendChild(input);
      try {
        act(() => {
          input.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        });
        expect(result.current).toBe(false);
      } finally {
        input.remove();
      }
    });

    it('ignores space when target is a textarea element', () => {
      const { result } = renderHook(() => useKeyHeld(' '));
      const textarea = document.createElement('textarea');
      document.body.appendChild(textarea);
      try {
        act(() => {
          textarea.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        });
        expect(result.current).toBe(false);
      } finally {
        textarea.remove();
      }
    });

    it('ignores space when target has data-editor-interactive', () => {
      const { result } = renderHook(() => useKeyHeld(' '));
      const div = document.createElement('div');
      div.setAttribute('data-editor-interactive', 'true');
      document.body.appendChild(div);
      try {
        act(() => {
          div.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        });
        expect(result.current).toBe(false);
      } finally {
        div.remove();
      }
    });

    it('resets on window blur', () => {
      const { result } = renderHook(() => useKeyHeld(' '));
      act(() => { fireKeyDown(' '); });
      expect(result.current).toBe(true);
      act(() => { window.dispatchEvent(new Event('blur')); });
      expect(result.current).toBe(false);
    });

    it('ignores non-space keys', () => {
      const { result } = renderHook(() => useKeyHeld(' '));
      act(() => { fireKeyDown('a'); });
      expect(result.current).toBe(false);
    });
  });

  describe('letter key', () => {
    it('tracks a letter key hold', () => {
      const { result } = renderHook(() => useKeyHeld('b'));
      expect(result.current).toBe(false);
      act(() => { fireKeyDown('b'); });
      expect(result.current).toBe(true);
      act(() => { fireKeyUp('b'); });
      expect(result.current).toBe(false);
    });

    it('matches case-insensitively', () => {
      const { result } = renderHook(() => useKeyHeld('b'));
      act(() => { fireKeyDown('B'); });
      expect(result.current).toBe(true);
      act(() => { fireKeyUp('B'); });
      expect(result.current).toBe(false);
    });
  });

  describe('with Ctrl, Cmd or Alt held (#57)', () => {
    it('leaves Ctrl+F, Cmd+F and Alt+F to the browser', () => {
      const { result } = renderHook(() => useKeyHeld('f'));
      for (const modifier of ['ctrlKey', 'metaKey', 'altKey'] as const) {
        let event: KeyboardEvent | undefined;
        act(() => { event = fireKeyDown('f', { [modifier]: true, cancelable: true }); });
        expect(event?.defaultPrevented).toBe(false);
        expect(result.current).toBe(false);
      }
    });

    it('leaves Ctrl+Space to the browser', () => {
      const { result } = renderHook(() => useKeyHeld(' '));
      let event: KeyboardEvent | undefined;
      act(() => { event = fireKeyDown(' ', { ctrlKey: true, cancelable: true }); });
      expect(event?.defaultPrevented).toBe(false);
      expect(result.current).toBe(false);
    });

    it('still holds with Shift', () => {
      const { result } = renderHook(() => useKeyHeld('f'));
      act(() => { fireKeyDown('F', { shiftKey: true, cancelable: true }); });
      expect(result.current).toBe(true);
    });
  });

  describe('on a non-Latin keyboard layout (#104)', () => {
    it('finds a letter key by its position', () => {
      const { result } = renderHook(() => useKeyHeld('f'));
      // Russian layout: the key of F types this letter.
      act(() => { fireKeyDown('\u0430', { code: 'KeyF' }); });
      expect(result.current).toBe(true);
      act(() => { window.dispatchEvent(new KeyboardEvent('keyup', { key: '\u0430', code: 'KeyF' })); });
      expect(result.current).toBe(false);
    });

    it('follows the letters of a Latin layout wherever its keys are', () => {
      const { result } = renderHook(() => useKeyHeld('f'));
      // A layout with another letter on the key of F.
      act(() => { fireKeyDown('u', { code: 'KeyF' }); });
      expect(result.current).toBe(false);
    });
  });
});
