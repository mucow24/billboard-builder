import { useLayoutEffect, useState, type DependencyList } from 'react';
import type { Texture } from 'pixi.js';

import { canvasTexture } from './canvasTexture';

/**
 * The texture of the canvas `makeCanvas` draws, made anew whenever `deps`
 * change, or null where it draws none.
 *
 * It is made in a layout effect and destroyed, with its canvas's memory given
 * back, by the effect's cleanup, never in render: React's strict mode calls
 * render functions and memos twice in development and keeps one result, so a
 * texture made there would leak. It runs effects twice too, and each run frees
 * what it made. The new texture is set before the browser paints or Pixi
 * draws a frame, so no frame shows the one destroyed.
 *
 * A new canvas needs a new texture: a Pixi sprite derives its scale from its
 * texture's size only when the texture object changes, so a canvas resized
 * behind a texture in use leaves the sprite at the old size.
 */
export function useCanvasTexture(makeCanvas: () => HTMLCanvasElement | null, deps: DependencyList): Texture | null {
  const [texture, setTexture] = useState<Texture | null>(null);
  useLayoutEffect(() => {
    const canvas = makeCanvas();
    const made = canvas ? canvasTexture(canvas) : null;
    setTexture(made);
    if (!canvas || !made) return;
    return () => {
      made.destroy(true);
      canvas.width = 0;
      canvas.height = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps are the caller's, which lint checks at each call (additionalHooks).
  }, deps);
  return texture;
}
