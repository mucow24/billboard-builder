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

    function handlePointerDown() {
      pointerPressed = true;
    }

    function handlePointerUp() {
      pointerPressed = false;
    }

    function handleFocusIn(event: FocusEvent) {
      pointerFocused = pointerPressed ? event.target : null;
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

    // Captured, so a handler that stops the press cannot hide it from here.
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('pointerup', handlePointerUp, true);
    window.addEventListener('pointercancel', handlePointerUp, true);
    window.addEventListener('focusin', handleFocusIn, true);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('pointerup', handlePointerUp, true);
      window.removeEventListener('pointercancel', handlePointerUp, true);
      window.removeEventListener('focusin', handleFocusIn, true);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [key]);

  return held;
}
