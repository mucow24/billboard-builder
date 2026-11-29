import { useLayoutEffect, useRef, useState } from 'react';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any handler signature
type Callbacks = Record<string, (...args: any[]) => unknown>;

/**
 * An object that never changes, holding for each function in `callbacks` one
 * whose identity never changes and which always calls the newest one. The
 * keys are read on the first render only.
 *
 * For handlers passed into the Pixi scene. @pixi/react renders the scene in a
 * React root of its own, which commits a moment after the DOM tree does. In
 * between, a Pixi event reaches the previous render's handler, which still
 * sees the state from before: a press on an item right after a click on
 * blank canvas found the item still selected, though the deselect had
 * already rendered (#112); a click on blank canvas right after drawing a
 * rectangle drew a second one, the tool not yet back to Select. These are
 * updated when the DOM tree commits.
 */
export function useLatestCallbacks<T extends Callbacks>(callbacks: T): T {
  const latest = useRef(callbacks);
  useLayoutEffect(() => {
    latest.current = callbacks;
  });
  const [stable] = useState(
    () =>
      Object.fromEntries(
        Object.keys(callbacks).map((key) => [
          key,
          (...args: unknown[]) => latest.current[key](...args),
        ]),
      ) as T,
  );
  return stable;
}
