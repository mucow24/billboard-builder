import { useEffect, useState } from 'react';

import { isEditableTarget } from '../editor/rendering/domUtils';
import { getShortcutKey } from './shortcutKey';

/**
 * Controls a press of Space activates: a button clicks, a checkbox toggles.
 * Links are left out, as Space on a link only scrolls the page.
 */
const SPACE_ACTIVATED_SELECTOR = [
  'button',
  'summary',
  '[role="button"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="radio"]',
  '[role="tab"]',
  '[role="option"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
].join(', ');

export function useKeyHeld(key: string): boolean {
  const [held, setHeld] = useState(false);

  useEffect(() => {
    const lowerKey = key.toLowerCase();
    // The element that took focus from the last mouse or pen press, if focus
    // is still there. A button clicked with the mouse keeps the focus, and
    // holding Space to pan after the click must not press it again.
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

    // Space on a control the keyboard brought focus to is that control's own
    // key: it presses the button, as Enter does.
    function isKeyboardFocusedControl(target: EventTarget | null) {
      return (
        lowerKey === ' ' &&
        target instanceof Element &&
        target !== pointerFocused &&
        target.closest(SPACE_ACTIVATED_SELECTOR) !== null
      );
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (getShortcutKey(event) !== lowerKey || event.repeat) {
        return;
      }
      // Ctrl+F, Cmd+F or Ctrl+Space is a shortcut of the browser or the
      // system, not a hold of this key.
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (isEditableTarget(event.target) || isKeyboardFocusedControl(event.target)) {
        return;
      }
      event.preventDefault();
      setHeld(true);
    }

    function handleKeyUp(event: KeyboardEvent) {
      if (getShortcutKey(event) === lowerKey) {
        setHeld(false);
      }
    }

    function handleBlur() {
      setHeld(false);
    }

    // Only Space is a control's own key, so only Space follows pointer focus.
    // Captured, so a handler that stops the press cannot hide it from here.
    const tracksPointerFocus = lowerKey === ' ';
    if (tracksPointerFocus) {
      window.addEventListener('pointerdown', handlePointerDown, true);
      window.addEventListener('pointerup', handlePointerUp, true);
      window.addEventListener('pointercancel', handlePointerUp, true);
      window.addEventListener('focusin', handleFocusIn, true);
      window.addEventListener('focusout', handleFocusOut, true);
    }
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      if (tracksPointerFocus) {
        window.removeEventListener('pointerdown', handlePointerDown, true);
        window.removeEventListener('pointerup', handlePointerUp, true);
        window.removeEventListener('pointercancel', handlePointerUp, true);
        window.removeEventListener('focusin', handleFocusIn, true);
        window.removeEventListener('focusout', handleFocusOut, true);
      }
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [key]);

  return held;
}
