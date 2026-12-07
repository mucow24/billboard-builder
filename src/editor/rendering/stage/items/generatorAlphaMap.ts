import {
  generatorAlphaMapFromRgba,
  generatorAlphaMapSize,
  type GeneratorAlphaMap,
} from '../../interaction/generatorHitMap';

function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * The alpha map of a generator drawn into `source` (its whole canvas,
 * `canvasWidth` by `canvasHeight` in canvas units, at any pixel scale).
 *
 * The picture is halved until one more halving would make it smaller than
 * the map, then drawn at the map's size: each halving with smoothing on
 * averages two by two pixels, so a map pixel is close to the average of the
 * patch it covers, where one shrink of eight times or more would sample only a
 * few of its pixels and miss thin lines. Null when no 2D context is to be had.
 */
export function readGeneratorAlphaMap(
  source: HTMLCanvasElement,
  canvasWidth: number,
  canvasHeight: number,
): GeneratorAlphaMap | null {
  const size = generatorAlphaMapSize(canvasWidth, canvasHeight);
  let current: HTMLCanvasElement = source;
  while (current.width >= size.width * 2 && current.height >= size.height * 2) {
    const half = canvasOf(Math.ceil(current.width / 2), Math.ceil(current.height / 2));
    const context = half.getContext('2d');
    if (!context) return null;
    context.imageSmoothingEnabled = true;
    context.drawImage(current, 0, 0, half.width, half.height);
    if (current !== source) current.width = 0;
    current = half;
  }
  const map = canvasOf(size.width, size.height);
  const context = map.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(current, 0, 0, size.width, size.height);
  if (current !== source) current.width = 0;
  const { data } = context.getImageData(0, 0, size.width, size.height);
  map.width = 0;
  return generatorAlphaMapFromRgba(data, size.width, size.height);
}

/**
 * The alpha map of a generator's drawing, read from `source` the first time it
 * is asked for (`get`), not when the drawing is made: a slider drag in the
 * panel draws the pattern at every step, and nobody points at the canvas then.
 */
export interface LazyGeneratorAlphaMap {
  get(): GeneratorAlphaMap | null;
  /** Whether `get` has read the map yet. */
  readonly read: boolean;
}

export function lazyGeneratorAlphaMap(
  source: HTMLCanvasElement,
  canvasWidth: number,
  canvasHeight: number,
): LazyGeneratorAlphaMap {
  let map: GeneratorAlphaMap | null | undefined;
  return {
    get: () => {
      if (map === undefined) map = readGeneratorAlphaMap(source, canvasWidth, canvasHeight);
      return map;
    },
    get read() {
      return map !== undefined;
    },
  };
}
