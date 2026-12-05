import { FillGradient, type LinearGradientOptions, type Texture } from 'pixi.js';

import { useOwned } from './useCanvasTexture';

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
 * a layout effect and destroyed by its cleanup (`useColourStrips`).
 *
 * Borrowing relies on two facts of Pixi, pinned by useGradientStrip.test.ts: a
 * FillGradient that has a texture builds none (`buildLinearGradient` returns
 * early), and a Graphics destroyed without options, as @pixi/react removes
 * one, leaves its fills' textures alone.
 */
export function useGradientStrip(from: string | null, to: string): Texture | null {
  return useColourStrips(from === null ? [] : [JSON.stringify([from, to])])?.values().next().value?.texture ?? null;
}

/**
 * The colour strips of every pair of colours in `keys` (each the JSON of the
 * two colours, as `colourStripKey` gives them), by key: one gradient per pair,
 * built in a layout effect and destroyed with its strip by the cleanup
 * (`useOwned`), however often the item is drawn. A text item lends them to its
 * gradients (B29), a shape to its fill.
 */
export function useColourStrips(keys: readonly string[]): ReadonlyMap<string, FillGradient> | null {
  const key = JSON.stringify([...new Set(keys)].sort());
  return useOwned(
    () => {
      const pairs = JSON.parse(key) as string[];
      if (pairs.length === 0) return null;
      return new Map(
        pairs.map((pair) => {
          const [from, to] = JSON.parse(pair) as [string, string];
          const gradient = new FillGradient(gradientOptions(from, to));
          gradient.buildGradient();
          return [pair, gradient] as const;
        }),
      );
    },
    (gradients) => {
      for (const gradient of gradients.values()) gradient.destroy();
    },
    [key],
  );
}
