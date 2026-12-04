import { useEffect, useState } from 'react';

import { getDevicePixelRatio } from './viewportMath';

/**
 * The window's device pixel ratio, kept current: it changes with the browser
 * zoom and when the window moves to a monitor with another pixel density.
 *
 * A `(resolution: Ndppx)` media query reports when the ratio leaves N, so it
 * is set up again for each new ratio. The window's resize event, which a
 * browser zoom also fires, is a second way to notice; it leaves the query
 * alone while the ratio stays the same, as it does through a window drag.
 */
export function useDevicePixelRatio(): number {
  const [devicePixelRatio, setDevicePixelRatio] = useState(getDevicePixelRatio);

  useEffect(() => {
    let query: MediaQueryList | null = null;
    let queriedRatio: number | null = null;
    const update = () => {
      const current = getDevicePixelRatio();
      if (current === queriedRatio) {
        return;
      }
      queriedRatio = current;
      setDevicePixelRatio(current);
      query?.removeEventListener('change', update);
      query = typeof window.matchMedia === 'function'
        ? window.matchMedia(`(resolution: ${current}dppx)`)
        : null;
      query?.addEventListener('change', update);
    };
    update();
    window.addEventListener('resize', update);
    return () => {
      query?.removeEventListener('change', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  return devicePixelRatio;
}
