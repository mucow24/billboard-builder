import { useCallback, useEffect, useRef } from 'react';

export interface PointerFocusWatch {
  /** Whether a mouse, pen or touch press put focus on this element, and focus is still there. */
  isPointerFocused(target: EventTarget | null): boolean;
  stop(): void;
}

/**
 * Follows which element took focus from a pointer press, for as long as it
 * keeps focus. A button (a Layers row's select button too) clicked with the
 * mouse keeps the focus, and Space pressed after the click is the canvas's (hold to pan),
 * not that control's; Space on a control the keyboard focused is the
 * control's own key.
 *
 * `:focus-visible` cannot tell the two apart: Chromium reports it on a
 * mouse-clicked button when Space's keydown arrives.
 */
export function watchPointerFocus(): PointerFocusWatch {
  let pointerFocused: EventTarget | null = null;
  let pointerPressed = false;

  function handlePointerDown(event: Event) {
    pointerPressed = true;
    // A press inside the element that already has focus fires no focusin,
    // so clicking a button the keyboard focused records it here.
    const active = document.activeElement;
    if (
      active !== null &&
      active !== document.body &&
      event.target instanceof Node &&
      active.contains(event.target)
    ) {
      pointerFocused = active;
    }
  }

  function handlePointerUp() {
    pointerPressed = false;
  }

  function handleFocusIn(event: FocusEvent) {
    if (pointerPressed) {
      pointerFocused = event.target;
    } else if (event.target !== pointerFocused) {
      pointerFocused = null;
    }
    // Otherwise focus came back to the recorded element with no press, as
    // it does when the window or tab is focused again: keep the record.
  }

  // Focus that leaves for the page body (a click on empty space) fires no
  // focusin, so the record is cleared here. When the window loses focus,
  // the document no longer has it, and the element gets focus back later.
  function handleFocusOut() {
    if (document.hasFocus()) {
      pointerFocused = null;
    }
  }

  // Captured, so a handler that stops the press cannot hide it from here.
  window.addEventListener('pointerdown', handlePointerDown, true);
  window.addEventListener('pointerup', handlePointerUp, true);
  window.addEventListener('pointercancel', handlePointerUp, true);
  window.addEventListener('focusin', handleFocusIn, true);
  window.addEventListener('focusout', handleFocusOut, true);

  return {
    isPointerFocused: (target) => target !== null && target === pointerFocused,
    stop() {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('pointerup', handlePointerUp, true);
      window.removeEventListener('pointercancel', handlePointerUp, true);
      window.removeEventListener('focusin', handleFocusIn, true);
      window.removeEventListener('focusout', handleFocusOut, true);
    },
  };
}

/** `watchPointerFocus` for a component's lifetime. The returned check is stable. */
export function usePointerFocus(): (target: EventTarget | null) => boolean {
  const watchRef = useRef<PointerFocusWatch | null>(null);

  useEffect(() => {
    const watch = watchPointerFocus();
    watchRef.current = watch;
    return () => {
      watch.stop();
      watchRef.current = null;
    };
  }, []);

  return useCallback((target) => watchRef.current?.isPointerFocused(target) ?? false, []);
}
