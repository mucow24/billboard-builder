import type { Point } from '../../geometry/transform2d';
import type { RenderableCanvasItem } from './renderAdapter';

/**
 * How much of a generator must show under the pointer for it to take a press
 * or a hover: its drawn alpha, averaged over the patch of the canvas one
 * pixel of its alpha map covers, times the opacity the user sees. Below it,
 * the pointer goes to what is under the generator.
 */
export const GENERATOR_HIT_ALPHA_CUTOFF = 0.25;

/** The longest side of a generator's alpha map, in pixels. */
export const GENERATOR_HIT_MAP_MAX_SIDE = 256;

/**
 * How much of a generator shows over its canvas, coarsely: one byte of alpha
 * (0 to 255) a pixel, each pixel the average of the patch of the canvas it
 * covers, rows from the top.
 */
export interface GeneratorAlphaMap {
  width: number;
  height: number;
  alpha: Uint8Array;
}

/** The size of the alpha map of a canvas `canvasWidth` by `canvasHeight`: at most `GENERATOR_HIT_MAP_MAX_SIDE` on its long side. */
export function generatorAlphaMapSize(canvasWidth: number, canvasHeight: number): { width: number; height: number } {
  const scale = Math.min(1, GENERATOR_HIT_MAP_MAX_SIDE / Math.max(canvasWidth, canvasHeight, 1));
  return {
    width: Math.max(1, Math.round(canvasWidth * scale)),
    height: Math.max(1, Math.round(canvasHeight * scale)),
  };
}

/** The alpha bytes of RGBA pixels, `width` by `height`, as `getImageData` gives them. */
export function generatorAlphaMapFromRgba(rgba: ArrayLike<number>, width: number, height: number): GeneratorAlphaMap {
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i += 1) alpha[i] = rgba[i * 4 + 3];
  return { width, height, alpha };
}

/**
 * Whether a generator shows enough at `point` (canvas units, from the
 * canvas's top left) to take the pointer: the map's pixel there, times
 * `opacity`, at least `GENERATOR_HIT_ALPHA_CUTOFF`. Off the canvas it does not.
 * `opacity` is the one the user sees: the item's, and its groups'.
 */
export function generatorShowsAt(
  map: GeneratorAlphaMap,
  canvas: { width: number; height: number },
  point: Point,
  opacity: number,
): boolean {
  if (point.x < 0 || point.y < 0 || point.x > canvas.width || point.y > canvas.height) return false;
  const column = Math.min(map.width - 1, Math.floor((point.x / canvas.width) * map.width));
  const row = Math.min(map.height - 1, Math.floor((point.y / canvas.height) * map.height));
  return (map.alpha[row * map.width + column] / 255) * opacity >= GENERATOR_HIT_ALPHA_CUTOFF;
}

/**
 * Whether a generator's hit area holds `point`: off the canvas never, and
 * without asking for the map, which may have to be read (the inspector lies
 * over the stage, and Pixi hit-tests the pointer's moves there too); before
 * the generator's first drawing, or with no map to be had, anywhere on it;
 * else where it shows (`generatorShowsAt`).
 */
export function generatorHitAreaHolds(
  map: { get(): GeneratorAlphaMap | null } | null,
  canvas: { width: number; height: number },
  point: Point,
  opacity: number,
): boolean {
  if (point.x < 0 || point.y < 0 || point.x > canvas.width || point.y > canvas.height) return false;
  const read = map?.get();
  return read ? generatorShowsAt(read, canvas, point, opacity) : true;
}

/**
 * The generator a press or a hover goes to when it landed on nothing else:
 * the top-most of `items` (bottom first, as drawn) that is a generator
 * `takesPointer` allows and whose box holds `point`. Null when there is none.
 * A sparse generator over an empty part of the canvas is still easy to select.
 */
export function generatorUnderBarePoint(
  items: readonly RenderableCanvasItem[],
  point: Point,
  takesPointer: (item: RenderableCanvasItem) => boolean,
): RenderableCanvasItem | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item.kind !== 'generator' || !takesPointer(item)) continue;
    if (point.x >= item.x && point.y >= item.y && point.x <= item.x + item.width && point.y <= item.y + item.height) {
      return item;
    }
  }
  return null;
}
