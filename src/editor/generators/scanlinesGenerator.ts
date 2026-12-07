import { rgba } from '../color/colorUtils';
import type { GeneratorSpec } from './index';

export type ScanlinesGeneratorParams = {
  generatorType: 'scanlines';
  scanlineColor: string;
  opacity: number;
  scanlineHeight: number;
  scanlineSpacing: number;
};

export const scanlinesGeneratorSpec: GeneratorSpec<ScanlinesGeneratorParams> = {
  type: 'scanlines',
  label: 'Scanlines',
  fields: [
    { key: 'scanlineColor', label: 'Scanline Color', tooltip: 'Color of the lines.', type: 'color' },
    { key: 'opacity', label: 'Line opacity', tooltip: 'Transparency of the lines, from 0 (invisible) to 1 (solid).', type: 'range', min: 0, max: 1, step: 0.01, textMin: 0, textMax: 1, fileMin: 0, fileMax: 1 },
    { key: 'scanlineHeight', label: 'Height', tooltip: 'Thickness of each line, in pixels.', type: 'range', min: 1, max: 20, step: 1, integer: true, textMin: 1, textMax: Infinity, fileMin: 1 },
    { key: 'scanlineSpacing', label: 'Spacing', tooltip: 'Gap between lines, in pixels.', type: 'range', min: 1, max: 20, step: 1, integer: true, textMin: 0, textMax: Infinity, fileMin: 0 },
  ],
  createDefaultParams(): ScanlinesGeneratorParams {
    return {
      generatorType: 'scanlines',
      scanlineColor: '#000000',
      opacity: 1,
      scanlineHeight: 5,
      scanlineSpacing: 5,
    };
  },
  draw(ctx, w, h, params) {
    const lineHeight = Math.max(1, params.scanlineHeight);
    const gap = Math.max(0, params.scanlineSpacing);
    const step = lineHeight + gap;

    ctx.save();
    ctx.fillStyle = rgba(params.scanlineColor, params.opacity);
    for (let y = 0; y < h; y += step) {
      ctx.fillRect(0, y, w, lineHeight);
    }
    ctx.restore();
  },
};
