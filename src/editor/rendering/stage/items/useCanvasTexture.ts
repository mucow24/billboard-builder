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
  return useCanvasImage(() => {
    const canvas = makeCanvas();
    return canvas ? { canvas } : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps are the caller's, which lint checks at each call (additionalHooks).
  }, deps)?.texture ?? null;
}

/**
 * `useCanvasTexture` for a drawing that says more than its canvas: what
 * `draw` returned, with the texture of its canvas, under the same ownership.
 * The text's shadow and outline images say where they go and at what
 * resolution.
 */
export function useCanvasImage<Image extends { canvas: HTMLCanvasElement }>(
  draw: () => Image | null,
  deps: DependencyList,
): { image: Image; texture: Texture } | null {
  const [drawn, setDrawn] = useState<{ image: Image; texture: Texture } | null>(null);
  useLayoutEffect(() => {
    const image = draw();
    const made = image ? { image, texture: canvasTexture(image.canvas) } : null;
    setDrawn(made);
    if (!made) return;
    return () => {
      made.texture.destroy(true);
      made.image.canvas.width = 0;
      made.image.canvas.height = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps are the caller's, which lint checks at each call (additionalHooks).
  }, deps);
  return drawn;
}
