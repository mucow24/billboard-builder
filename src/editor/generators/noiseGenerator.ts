import { mulberry32 } from './random';
import type { GeneratorSpec } from './index';

export type NoiseGeneratorParams = {
  generatorType: 'noise';
  intensity: number;
  /** The side of one grain, in canvas pixels. */
  noisePixelSize: number;
  /** Each grain a random color rather than a random grey. */
  noiseColor: boolean;
  seedOverride: number | null;
};

/** Mixed into the seed for colour noise's green and blue (golden ratio, 32 bits). */
const TINT_SEED = 0x9e3779b9;

let noiseCanvas: HTMLCanvasElement | null = null;
let noiseCtx: CanvasRenderingContext2D | null = null;

export const noiseGeneratorSpec: GeneratorSpec<NoiseGeneratorParams> = {
  type: 'noise',
  label: 'Noise',
  fields: [
    { key: 'intensity', label: 'Intensity', tooltip: 'Strength of the grain, from 0 (none) to 1 (strongest).', type: 'range', min: 0, max: 1, step: 0.001, textMin: 0, textMax: 1, fileMin: 0, fileMax: 1 },
    { key: 'noisePixelSize', label: 'Pixel size', tooltip: 'Size of each grain, in canvas pixels. The grain is the same at every zoom and in every export.', type: 'range', min: 1, max: 32, step: 1, integer: true, textMin: 1, textMax: Infinity, fileMin: 1 },
    { key: 'noiseColor', label: 'Color noise', tooltip: 'Give each grain a random color instead of a random grey.', type: 'checkbox' },
    { key: 'seedOverride', label: 'Seed Override', tooltip: "Fix the random pattern to a number of your choice. Leave at 0 to use the item's own random pattern.", type: 'optionalNumber', min: 0 },
  ],
  createDefaultParams(): NoiseGeneratorParams {
    return {
      generatorType: 'noise',
      intensity: 0.05,
      noisePixelSize: 1,
      noiseColor: false,
      seedOverride: null,
    };
  },
  draw(ctx, w, h, params, seed) {
    if (params.intensity <= 0) return;
    const rng = mulberry32(params.seedOverride ?? seed);

    if (!noiseCanvas) {
      noiseCanvas = document.createElement('canvas');
      noiseCtx = noiseCanvas.getContext('2d');
    }
    // One sample per grain, a grain being a square of canvas pixels, so the
    // grain is the same at every zoom and in every export (B101), and the
    // work does not grow with the zoom. It is drawn up over the canvas
    // unsmoothed, each sample a square. At a grain of 1 pixel and a scale
    // of 1 this is the noise there always was: the same random numbers, in
    // the same order, on the same pixels.
    const size = Math.max(1, Math.round(params.noisePixelSize));
    const columns = Math.max(1, Math.ceil(w / size));
    const rows = Math.max(1, Math.ceil(h / size));
    if (noiseCanvas.width !== columns) noiseCanvas.width = columns;
    if (noiseCanvas.height !== rows) noiseCanvas.height = rows;
    if (!noiseCtx) return;

    const image = noiseCtx.createImageData(columns, rows);
    const data = image.data;
    const alpha = Math.round(255 * params.intensity);
    // Colour noise keeps each grain's grey as its red and takes green and
    // blue from a second stream, so ticking it tints the grain rather than
    // reshuffling it; grey noise never starts that stream.
    const tint = params.noiseColor ? mulberry32(((params.seedOverride ?? seed) ^ TINT_SEED) >>> 0) : null;
    for (let i = 0; i < data.length; i += 4) {
      const n = Math.floor(rng() * 255);
      data[i] = n;
      data[i + 1] = tint ? Math.floor(tint() * 255) : n;
      data[i + 2] = tint ? Math.floor(tint() * 255) : n;
      data[i + 3] = alpha;
    }
    noiseCtx.putImageData(image, 0, 0);
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(noiseCanvas, 0, 0, columns * size, rows * size);
    ctx.restore();
  },
};
