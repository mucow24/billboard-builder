import { useEffect, useState } from 'react';

export interface ModifierKeyState {
  altKey: boolean;
}

const DEFAULT_MODIFIER_KEYS: ModifierKeyState = {
  altKey: false,
};

/**
 * Whether Alt is held, from the window's key events, for the viewport's
 * cursor. Losing the window's focus releases it: the key-up goes elsewhere.
 * Pointer gestures read their modifiers from the pointer event itself.
 */
export function useModifierKeys() {
  const [modifierKeys, setModifierKeys] = useState(DEFAULT_MODIFIER_KEYS);

  useEffect(() => {
    function trackAlt(event: KeyboardEvent, pressed: boolean) {
      if (event.key === 'Alt') {
        setModifierKeys((current) => (current.altKey === pressed ? current : { altKey: pressed }));
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      trackAlt(event, true);
    }

    function handleKeyUp(event: KeyboardEvent) {
      trackAlt(event, false);
    }

    function handleWindowBlur() {
      setModifierKeys(DEFAULT_MODIFIER_KEYS);
    }

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, []);

  return { modifierKeys };
}
