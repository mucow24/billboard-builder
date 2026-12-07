import { mulberry32 } from './random';
import { MAX_GENERATOR_COUNT } from './generatorLimits';
import type { GeneratorSpec } from './index';

export type ZigzagsGeneratorParams = {
  generatorType: 'zigzags';
  accentColor: string;
  bandColorA: string;
  count: number;
  zigzagAmplitude: number;
  thickness: number;
  opacity: number;
  seedOverride: number | null;
};

export const zigzagsGeneratorSpec: GeneratorSpec<ZigzagsGeneratorParams> = {
  type: 'zigzags',
  label: 'Zigzags',
  fields: [
    { key: 'accentColor', label: 'Accent Color', tooltip: 'Color of every other zigzag line.', type: 'color' },
    { key: 'bandColorA', label: 'Secondary Color', tooltip: 'Color of the lines in between.', type: 'color' },
    { key: 'count', label: 'Count', tooltip: 'Number of zigzag lines, stacked top to bottom.', type: 'range', min: 1, max: 48, step: 1, integer: true, textMin: 1, textMax: MAX_GENERATOR_COUNT, fileMin: 0, fileMax: MAX_GENERATOR_COUNT },
    { key: 'zigzagAmplitude', label: 'Amplitude', tooltip: "Height of each zigzag's peaks, in pixels.", type: 'range', min: 0, max: 160, step: 1, textMin: 0, textMax: Infinity, fileMin: 0 },
    { key: 'thickness', label: 'Thickness', tooltip: 'Width of the lines, in pixels.', type: 'range', min: 1, max: 64, step: 1, textMin: 1, textMax: Infinity, fileMin: 0 },
    { key: 'opacity', label: 'Line opacity', tooltip: 'Transparency of the lines, from 0 (invisible) to 1 (solid).', type: 'range', min: 0, max: 1, step: 0.01, textMin: 0, textMax: 1, fileMin: 0, fileMax: 1 },
    { key: 'seedOverride', label: 'Seed Override', tooltip: "Fix the random pattern to a number of your choice. Leave at 0 to use the item's own random pattern.", type: 'optionalNumber', min: 0 },
  ],
  createDefaultParams(): ZigzagsGeneratorParams {
    return {
      generatorType: 'zigzags',
      accentColor: '#ff2d95',
      bandColorA: '#8d1fff',
      count: 9,
      zigzagAmplitude: 48,
      thickness: 8,
      opacity: 0.85,
      seedOverride: null,
    };
  },
  draw(ctx, w, h, params, seed) {
    if (params.count <= 0 || params.opacity <= 0 || params.thickness <= 0) return;
    const rng = mulberry32(params.seedOverride ?? seed);
    ctx.save();
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
    ctx.globalAlpha = params.opacity;
    for (let i = 0; i < params.count; i++) {
      const y = ((i + 0.5) / params.count) * h;
      const step = Math.max(24, w / (8 + i + 2));
      const phase = rng() * step * 2;
      ctx.beginPath();
      for (let x = -step * 2; x <= w + step * 2; x += step) {
        const index = Math.floor((x + phase) / step);
        const dy = index % 2 === 0 ? -params.zigzagAmplitude : params.zigzagAmplitude;
        if (x === -step * 2) ctx.moveTo(x, y + dy);
        else ctx.lineTo(x, y + dy);
      }
      ctx.strokeStyle = i % 2 === 0 ? params.accentColor : params.bandColorA;
      ctx.lineWidth = params.thickness;
      ctx.stroke();
    }
    ctx.restore();
  },
};
