import { FillGradient, Matrix } from 'pixi.js';

import type { GradientFillItem } from '../../../document/documentTypes';
import { computeGradientEndpoints, computeGradientTextureMatrix } from '../../../geometry/gradientGeometry';

/** Length in texels of the colour strip a gradient is sampled from (Pixi's default). */
const GRADIENT_TEXTURE_SIZE = 256;

/** The gradient of a shape drawn from (0, 0), `width` by `height`. */
export function buildPixiGradient(item: GradientFillItem, width: number, height: number): FillGradient | null {
  const line = computeGradientEndpoints(item, width, height);
  if (!line) return null;
  // Pixi mirrors a gradient whose line runs right-and-up or left-and-down
  // when it builds the texture that shapes are filled with. So the texture is
  // built from a plain left-to-right line, which Pixi gets right, and then
  // laid along the real line with our own matrix.
  const grad = new FillGradient({
    type: 'linear',
    start: { x: 0, y: 0 },
    end: { x: 1, y: 0 },
    colorStops: [
      { offset: 0, color: item.fill },
      { offset: 1, color: item.secondaryFill },
    ],
    textureSpace: 'global',
    textureSize: GRADIENT_TEXTURE_SIZE,
  });
  grad.buildGradient();
  const m = computeGradientTextureMatrix(line, GRADIENT_TEXTURE_SIZE);
  grad.transform = new Matrix(m.a, m.b, m.c, m.d, m.tx, m.ty);
  return grad;
}
