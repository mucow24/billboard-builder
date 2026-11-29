import { useEffect, useState } from 'react';

import { isEditableTarget } from '../editor/rendering/domUtils';
import { watchPointerFocus } from './pointerFocus';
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
    // A button clicked with the mouse keeps the focus, and holding Space to
    // pan after the click must not press it again. Only Space is a control's
    // own key, so only Space follows pointer focus.
    const pointerFocus = lowerKey === ' ' ? watchPointerFocus() : null;

    // Space on a control the keyboard brought focus to is that control's own
    // key: it presses the button, as Enter does.
    function isKeyboardFocusedControl(target: EventTarget | null) {
      return (
        pointerFocus !== null &&
        target instanceof Element &&
        !pointerFocus.isPointerFocused(target) &&
        target.closest(SPACE_ACTIVATED_SELECTOR) !== null
      );
    }

    // Whether the press of the key now down is this hook's hold.
    let holding = false;

    function handleKeyDown(event: KeyboardEvent) {
      if (getShortcutKey(event) !== lowerKey) {
        return;
      }
      if (event.repeat) {
        // A key held past the repeat delay sends more keydowns. Each one
        // the hook's hold lets through arms a focused button again, and
        // the release then presses it, so they are kept from it too.
        if (holding) {
          event.preventDefault();
        }
        return;
      }
      holding = false;
      // Ctrl+F, Cmd+F or Ctrl+Space is a shortcut of the browser or the
      // system, not a hold of this key.
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (isEditableTarget(event.target) || isKeyboardFocusedControl(event.target)) {
        return;
      }
      event.preventDefault();
      holding = true;
      setHeld(true);
    }

    function handleKeyUp(event: KeyboardEvent) {
      if (getShortcutKey(event) === lowerKey) {
        holding = false;
        setHeld(false);
      }
    }

    function handleBlur() {
      holding = false;
      setHeld(false);
    }

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      pointerFocus?.stop();
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [key]);

  return held;
}
