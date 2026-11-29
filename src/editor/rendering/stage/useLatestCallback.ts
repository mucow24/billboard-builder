import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * A function whose identity never changes and which always calls the newest
 * `callback`.
 *
 * For handlers passed into the Pixi scene. @pixi/react renders the scene in a
 * React root of its own, which commits a moment after the DOM tree does. In
 * between, a Pixi event reaches the previous render's handler, which still
 * sees the state from before: a press on an item right after a click on
 * blank canvas found the item still selected, though the deselect had
 * already rendered (#112). This one is updated when the DOM tree commits.
 */
export function useLatestCallback<Args extends unknown[], Result>(
  callback: (...args: Args) => Result,
): (...args: Args) => Result {
  const latest = useRef(callback);
  useLayoutEffect(() => {
    latest.current = callback;
  });
  return useCallback((...args: Args) => latest.current(...args), []);
}
