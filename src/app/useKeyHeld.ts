import { useEffect, useState } from 'react';

import { isEditableTarget } from '../editor/rendering/domUtils';
import { getShortcutKey } from './shortcutKey';

export function useKeyHeld(key: string): boolean {
  const [held, setHeld] = useState(false);

  useEffect(() => {
    const lowerKey = key.toLowerCase();

    function handleKeyDown(event: KeyboardEvent) {
      if (getShortcutKey(event) !== lowerKey || event.repeat) {
        return;
      }
      // Ctrl+F, Cmd+F or Ctrl+Space is a shortcut of the browser or the
      // system, not a hold of this key.
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (isEditableTarget(event.target)) {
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

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [key]);

  return held;
}
