import { FillGradient, Matrix } from 'pixi.js';

import type { GradientFillItem } from '../../../document/documentTypes';
import { computeGradientEndpoints, computeGradientTextureMatrix } from '../../../geometry/gradientGeometry';
import type { Point } from '../../../geometry/transform2d';
import { GRADIENT_TEXTURE_SIZE, gradientOptions } from './useGradientStrip';

/**
 * The gradient of a text's fill, or of its underlines and strikethroughs, as
 * Pixi draws it, across a box `width` by `height`.
 *
 * `origin` is where that box starts in the space the gradient is resolved
 * in. A text texture starts above and to the left of the text by its padding,
 * and the text itself is placed inside the item's box, so its gradient has to
 * be moved back by both to stay on the box. Underlines and strikethroughs are
 * drawn from (0, 0) of the item.
 */
export function buildPixiGradient(
  item: GradientFillItem,
  width: number,
  height: number,
  origin: Point = { x: 0, y: 0 },
): FillGradient | null {
  const endpoints = computeGradientEndpoints(item, width, height);
  if (!endpoints) return null;
  const line = {
    x0: endpoints.x0 + origin.x,
    y0: endpoints.y0 + origin.y,
    x1: endpoints.x1 + origin.x,
    y1: endpoints.y1 + origin.y,
  };
  // Pixi mirrors a gradient whose line runs right-and-up or left-and-down
  // when it builds the texture that shapes are filled with. So the texture is
  // built from a plain left-to-right line, which Pixi gets right, and then
  // laid along the real line with our own matrix. Text does not use the
  // texture: it reads `start` and `end`, which are set to the real line after.
  const grad = new FillGradient(gradientOptions(item.fill, item.secondaryFill));
  grad.buildGradient();
  grad.start = { x: line.x0, y: line.y0 };
  grad.end = { x: line.x1, y: line.y1 };
  const m = computeGradientTextureMatrix(line, GRADIENT_TEXTURE_SIZE);
  grad.transform = new Matrix(m.a, m.b, m.c, m.d, m.tx, m.ty);
  return grad;
}
