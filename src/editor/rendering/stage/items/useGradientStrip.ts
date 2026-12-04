import { useLayoutEffect, useState } from 'react';
import { FillGradient, type LinearGradientOptions, type Texture } from 'pixi.js';

/** Length in texels of the colour strip a gradient is sampled from (Pixi's default). */
export const GRADIENT_TEXTURE_SIZE = 256;

/**
 * The options of a shape's gradient: a plain left-to-right line, which Pixi
 * gets right, laid along the real line afterwards with our own matrix (Pixi
 * mirrors a gradient whose line runs right-and-up or left-and-down when it
 * builds the strip itself).
 */
export function gradientOptions(from: string, to: string): LinearGradientOptions {
  return {
    type: 'linear',
    start: { x: 0, y: 0 },
    end: { x: 1, y: 0 },
    colorStops: [
      { offset: 0, color: from },
      { offset: 1, color: to },
    ],
    textureSpace: 'global',
    textureSize: GRADIENT_TEXTURE_SIZE,
  };
}

/**
 * The colour strip of a gradient from `from` to `to`, or null for no
 * gradient (`from` null). It depends on the two colours alone, so it is made
 * once per pair and borrowed by every redraw of the shape (`drawShape`):
 * moving, resizing or turning a gradient shape makes no texture. It is made in
 * a layout effect and destroyed by its cleanup, as `useCanvasTexture` does.
 *
 * Borrowing relies on two facts of Pixi, pinned by useGradientStrip.test.ts: a
 * FillGradient that has a texture builds none (`buildLinearGradient` returns
 * early), and a Graphics destroyed without options, as @pixi/react removes
 * one, leaves its fills' textures alone.
 */
export function useGradientStrip(from: string | null, to: string): Texture | null {
  const [strip, setStrip] = useState<Texture | null>(null);
  useLayoutEffect(() => {
    if (from === null) {
      setStrip(null);
      return;
    }
    const gradient = new FillGradient(gradientOptions(from, to));
    gradient.buildGradient();
    setStrip(gradient.texture);
    return () => gradient.destroy();
  }, [from, to]);
  return strip;
}
