import { useCallback, useEffect, useRef } from 'react';

import { useEditorStore } from './store';

/**
 * Bracket an interaction (slider drag, color wheel drag, a typing session in a
 * text field) so that all intermediate document updates coalesce into a
 * single undo entry.
 *
 * Call `start` from the control's pointer-down, passing the event. The
 * interaction ends by itself when that pointer is released or cancelled
 * anywhere in the window, or the window loses focus: a drag that began on the
 * control can be let go over anything, and a control that does not capture the
 * pointer (the color wheel) never hears of a release outside itself. An
 * interaction left open would swallow every later undo step. `end` is for a
 * caller that knows sooner.
 *
 * Returned `start` and `end` are idempotent — repeated calls within the same
 * interaction are no-ops — and the effect guarantees a `commitInteraction`
 * runs if the component unmounts mid-drag (e.g. the inspector reselects).
 */
export function useHistoryInteraction() {
  const beginInteraction = useEditorStore((s) => s.beginInteraction);
  const commitInteraction = useEditorStore((s) => s.commitInteraction);
  // Removes the window listeners of the interaction in progress; null when
  // there is none.
  const stopListeningRef = useRef<(() => void) | null>(null);

  const end = useCallback(() => {
    const stopListening = stopListeningRef.current;
    if (!stopListening) return;
    stopListeningRef.current = null;
    stopListening();
    commitInteraction();
  }, [commitInteraction]);

  const start = useCallback((event?: { pointerId?: number }) => {
    if (stopListeningRef.current) return;
    const pointerId = event?.pointerId;
    // Another pointer's release (a second finger tapping elsewhere) is not the
    // end of this drag. Without an id on either side, any release ends it.
    const handleRelease = (release: Event) => {
      const releasedId = (release as PointerEvent).pointerId;
      if (typeof pointerId === 'number' && typeof releasedId === 'number' && releasedId !== pointerId) {
        return;
      }
      end();
    };
    // Capture phase: a handler that stops the event from bubbling (the canvas,
    // a menu) must not hide the release.
    window.addEventListener('pointerup', handleRelease, true);
    window.addEventListener('pointercancel', handleRelease, true);
    // Not in the capture phase: blur does not bubble, so this hears the
    // window's own blur only, never that of an element inside it.
    window.addEventListener('blur', end);
    stopListeningRef.current = () => {
      window.removeEventListener('pointerup', handleRelease, true);
      window.removeEventListener('pointercancel', handleRelease, true);
      window.removeEventListener('blur', end);
    };
    beginInteraction();
  }, [beginInteraction, end]);

  useEffect(() => end, [end]);

  return { start, end };
}
