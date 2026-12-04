import { useEffect, useRef, useState } from 'react';

export interface ModifierKeyState {
  altKey: boolean;
}

const DEFAULT_MODIFIER_KEYS: ModifierKeyState = {
  altKey: false,
};

interface UseModifierKeysOptions {
  /** Called when the window loses focus, after the keys are reset. */
  onBlur?: () => void;
}

/**
 * Whether Alt is held, from the window's key events, for the viewport's
 * cursor. Losing the window's focus releases it: the key-up goes elsewhere.
 * Pointer gestures read their modifiers from the pointer event itself.
 */
export function useModifierKeys(options: UseModifierKeysOptions = {}) {
  const [modifierKeys, setModifierKeys] = useState(DEFAULT_MODIFIER_KEYS);
  const onBlurRef = useRef(options.onBlur);
  useEffect(() => {
    onBlurRef.current = options.onBlur;
  });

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
      onBlurRef.current?.();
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
