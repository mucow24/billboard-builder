import { rgba } from '../color/colorUtils';
import { computeGradientEndpoints } from '../color/gradientLine';
import type { GeneratorSpec } from './index';

export type ScanlinesGeneratorParams = {
  generatorType: 'scanlines';
  scanlineColor: string;
  /** The color the gradient ends on, while it is on. */
  scanlineSecondaryColor: string;
  scanlineGradient: boolean;
  /** Degrees, as a fill's: 0 runs top to bottom, 90 left to right. */
  scanlineGradientAngle: number;
  /** On: the gradient spans each line's own box. Off: it spans the canvas. */
  scanlineGradientPerLine: boolean;
  opacity: number;
  scanlineHeight: number;
  scanlineSpacing: number;
};

export const scanlinesGeneratorSpec: GeneratorSpec<ScanlinesGeneratorParams> = {
  type: 'scanlines',
  label: 'Scanlines',
  fields: [
    {
      key: 'scanlineColor', label: 'Scanline Color', type: 'color',
      tooltip: 'Color of the lines. With the gradient on, the color it starts from.',
      gradient: { secondaryKey: 'scanlineSecondaryColor', enabledKey: 'scanlineGradient' },
    },
    { key: 'scanlineSecondaryColor', label: 'Secondary color', tooltip: 'Color the gradient ends on.', type: 'color', shownIn: 'scanlineColor' },
    { key: 'scanlineGradient', label: 'Gradient', tooltip: 'Color the lines with a gradient.', type: 'checkbox', shownIn: 'scanlineColor' },
    { key: 'scanlineGradientAngle', label: 'Gradient angle', tooltip: 'Direction of the gradient in degrees. 0 runs top to bottom and 90 left to right. Only available while the gradient is on.', type: 'range', min: -180, max: 180, step: 1, textMin: -Infinity, textMax: Infinity, detent: { value: 0, threshold: 5 }, enabledBy: 'scanlineGradient' },
    { key: 'scanlineGradientPerLine', label: 'Gradient per line', tooltip: 'On, the gradient runs across each line by itself, so a top-to-bottom gradient repeats in every line. Off, it runs across the whole canvas.', type: 'checkbox', enabledBy: 'scanlineGradient' },
    { key: 'opacity', label: 'Line opacity', tooltip: 'Transparency of the lines, from 0 (invisible) to 1 (solid).', type: 'range', min: 0, max: 1, step: 0.01, textMin: 0, textMax: 1, fileMin: 0, fileMax: 1 },
    { key: 'scanlineHeight', label: 'Height', tooltip: 'Thickness of each line, in pixels.', type: 'range', min: 1, max: 20, step: 1, integer: true, textMin: 1, textMax: Infinity, fileMin: 1 },
    { key: 'scanlineSpacing', label: 'Spacing', tooltip: 'Gap between lines, in pixels.', type: 'range', min: 1, max: 20, step: 1, integer: true, textMin: 0, textMax: Infinity, fileMin: 0 },
  ],
  createDefaultParams(): ScanlinesGeneratorParams {
    return {
      generatorType: 'scanlines',
      scanlineColor: '#000000',
      scanlineSecondaryColor: '#30f2ff',
      scanlineGradient: false,
      scanlineGradientAngle: 0,
      scanlineGradientPerLine: false,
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
    // The gradient's box: the canvas, or one line's, at the top left.
    const line = params.scanlineGradient
      ? computeGradientEndpoints(
          { gradientEnabled: true, gradientAngle: params.scanlineGradientAngle },
          w,
          params.scanlineGradientPerLine ? lineHeight : h,
        )
      : null;
    if (!line) {
      ctx.fillStyle = rgba(params.scanlineColor, params.opacity);
      for (let y = 0; y < h; y += step) {
        ctx.fillRect(0, y, w, lineHeight);
      }
      ctx.restore();
      return;
    }
    const gradient = ctx.createLinearGradient(line.x0, line.y0, line.x1, line.y1);
    gradient.addColorStop(0, rgba(params.scanlineColor, params.opacity));
    gradient.addColorStop(1, rgba(params.scanlineSecondaryColor, params.opacity));
    ctx.fillStyle = gradient;
    for (let y = 0; y < h; y += step) {
      if (params.scanlineGradientPerLine) {
        // Each line is drawn at the top left of its own box, where its gradient is.
        ctx.save();
        ctx.translate(0, y);
        ctx.fillRect(0, 0, w, lineHeight);
        ctx.restore();
      } else {
        ctx.fillRect(0, y, w, lineHeight);
      }
    }
    ctx.restore();
  },
};
