import { mulberry32 } from './random';
import type { GeneratorSpec } from './index';

export type NoiseGeneratorParams = {
  generatorType: 'noise';
  intensity: number;
  seedOverride: number | null;
};

let noiseCanvas: HTMLCanvasElement | null = null;
let noiseCtx: CanvasRenderingContext2D | null = null;

export const noiseGeneratorSpec: GeneratorSpec<NoiseGeneratorParams> = {
  type: 'noise',
  label: 'Noise',
  fields: [
    { key: 'intensity', label: 'Intensity', tooltip: 'Strength of the grain, from 0 (none) to 1 (strongest).', type: 'range', min: 0, max: 1, step: 0.001, textMin: 0, textMax: 1, fileMin: 0, fileMax: 1 },
    { key: 'seedOverride', label: 'Seed Override', tooltip: "Fix the random pattern to a number of your choice. Leave at 0 to use the item's own random pattern.", type: 'optionalNumber', min: 0 },
  ],
  createDefaultParams(): NoiseGeneratorParams {
    return {
      generatorType: 'noise',
      intensity: 0.05,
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
    // Generate noise at the destination's physical pixel size so each output
    // pixel has its own random sample. Without this, a logical-size noise
    // canvas drawn into a scaled context produces blocky upscaled noise.
    const t = ctx.getTransform();
    const physW = Math.max(1, Math.round(w * t.a));
    const physH = Math.max(1, Math.round(h * t.d));
    if (noiseCanvas.width !== physW) noiseCanvas.width = physW;
    if (noiseCanvas.height !== physH) noiseCanvas.height = physH;
    if (!noiseCtx) return;

    const image = noiseCtx.createImageData(physW, physH);
    const data = image.data;
    const alpha = Math.round(255 * params.intensity);
    for (let i = 0; i < data.length; i += 4) {
      const n = Math.floor(rng() * 255);
      data[i] = n;
      data[i + 1] = n;
      data[i + 2] = n;
      data[i + 3] = alpha;
    }
    noiseCtx.putImageData(image, 0, 0);
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    // Bypass the caller's scale transform so noise lands 1:1 in physical pixels.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(noiseCanvas, 0, 0);
    ctx.restore();
  },
};
