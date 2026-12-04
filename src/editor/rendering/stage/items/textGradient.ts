import { CanvasTextMetrics, Color, FillGradient, FillPattern, Matrix, TextStyle } from 'pixi.js';
import type { Texture, TextStyleOptions } from 'pixi.js';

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
  const line = gradientLineOf(item, width, height, origin);
  if (!line) return null;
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

interface GradientLine {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function gradientLineOf(item: GradientFillItem, width: number, height: number, origin: Point): GradientLine | null {
  const endpoints = computeGradientEndpoints(item, width, height);
  if (!endpoints) return null;
  return {
    x0: endpoints.x0 + origin.x,
    y0: endpoints.y0 + origin.y,
    x1: endpoints.x1 + origin.x,
    y1: endpoints.y1 + origin.y,
  };
}

// ---------------------------------------------------------------------------
// See-through gradients on text (decision 14)
// ---------------------------------------------------------------------------

/**
 * A text gradient with a see-through colour, as data: Pixi's canvas text
 * writes a `FillGradient`'s stops without their alpha
 * (`getCanvasFillStyle`), so such a gradient is drawn into a strip of its
 * own and given to the text as a `FillPattern` of it instead
 * (`gradientPatternFill`). The strip's texture is made and freed by
 * `PixiTextContent`, never in render.
 */
export interface SeeThroughGradient {
  kind: 'see-through-gradient';
  from: string;
  to: string;
  /** The gradient's line, in px of the text's texture. */
  line: GradientLine;
  /** The text's texture in px: Pixi's measure of the text, plus its padding on every side. */
  width: number;
  height: number;
  /** Texels per px the text is rasterised at. */
  resolution: number;
}

export function isSeeThroughGradient(fill: unknown): fill is SeeThroughGradient {
  return typeof fill === 'object' && fill !== null && (fill as { kind?: unknown }).kind === 'see-through-gradient';
}

const isSeeThrough = (color: string) => Color.shared.setValue(color).alpha < 1;

/**
 * The fill of a text drawn with the gradient of `item` across a box `width`
 * by `height` starting at `origin` in its texture (see `buildPixiGradient`):
 * Pixi's own gradient where both colours are opaque, which draws exactly as
 * it always has, and a see-through gradient for `PixiTextContent` to make a
 * pattern of otherwise. `text`, `style` and `padding` are the text's, to
 * measure the texture the pattern must cover. Null without a gradient line.
 */
export function textGradientFill(
  item: GradientFillItem,
  width: number,
  height: number,
  origin: Point,
  texture: { text: string; style: TextStyleOptions; padding: number; resolution: number },
): FillGradient | SeeThroughGradient | null {
  if (!isSeeThrough(item.fill) && !isSeeThrough(item.secondaryFill)) {
    return buildPixiGradient(item, width, height, origin);
  }
  const line = gradientLineOf(item, width, height, origin);
  if (!line) return null;
  // As CanvasTextGenerator sizes the texture, in px.
  const measured = CanvasTextMetrics.measureText(texture.text || ' ', new TextStyle({ ...texture.style, padding: 0 }));
  return {
    kind: 'see-through-gradient',
    from: item.fill,
    to: item.secondaryFill,
    line,
    width: Math.ceil(Math.max(1, measured.width) + texture.padding * 2),
    height: Math.ceil(Math.max(1, measured.height) + texture.padding * 2),
    resolution: texture.resolution,
  };
}

/** Texels the strip keeps past each end of the texture's span, so that no corner samples the pattern's repeat. */
const STRIP_MARGIN = 2;
/** The longest strip, in texels: past it the strip has fewer texels than the screen has pixels along the line. */
const MAX_STRIP_TEXELS = 16_384;

/**
 * The strip of `gradient`, one texel high: `texels` long, its first texel at
 * `t0` along the gradient's line (0 at its start, 1 at its end) and each
 * texel `step` of it. It covers the projection of the whole texture onto the
 * line, a texel per device pixel along it, so that the pattern's repeat
 * (`'repeat'`, which Pixi hard-codes) never shows.
 */
export function gradientStrip(gradient: SeeThroughGradient): { t0: number; step: number; texels: number } {
  const { line, width, height } = gradient;
  const dx = line.x1 - line.x0;
  const dy = line.y1 - line.y0;
  const lengthSquared = dx * dx + dy * dy;
  const along = [
    [0, 0],
    [width, 0],
    [0, height],
    [width, height],
  ].map(([x, y]) => ((x - line.x0) * dx + (y - line.y0) * dy) / lengthSquared);
  const first = Math.min(...along);
  const span = Math.max(...along) - first;
  let step = 1 / (Math.sqrt(lengthSquared) * gradient.resolution);
  let texels = Math.ceil(span / step) + STRIP_MARGIN * 2;
  if (texels > MAX_STRIP_TEXELS) {
    texels = MAX_STRIP_TEXELS;
    step = span / (texels - STRIP_MARGIN * 2);
  }
  return { t0: first - STRIP_MARGIN * step, step, texels: Math.max(1, texels) };
}

/** The strip of `gradient` drawn with the 2D canvas's own gradient, every stop with its alpha; null without a canvas. */
export function drawGradientStrip(gradient: SeeThroughGradient): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const { t0, step, texels } = gradientStrip(gradient);
  const canvas = document.createElement('canvas');
  canvas.width = texels;
  canvas.height = 1;
  const context = canvas.getContext('2d');
  if (!context) return null;
  // Texel u holds t = t0 + u * step; the 2D gradient pads its end colours past the line by itself.
  const ramp = context.createLinearGradient(-t0 / step, 0, (1 - t0) / step, 0);
  ramp.addColorStop(0, Color.shared.setValue(gradient.from).toHexa());
  ramp.addColorStop(1, Color.shared.setValue(gradient.to).toHexa());
  context.fillStyle = ramp;
  context.fillRect(0, 0, texels, 1);
  return canvas;
}

/**
 * The matrix that lays the strip of `gradient` along its line: strip texels
 * to px of the text's texture. Across the line the strip's one row repeats.
 */
export function gradientStripMatrix(gradient: SeeThroughGradient): Matrix {
  const { t0, step } = gradientStrip(gradient);
  const { line } = gradient;
  const dx = line.x1 - line.x0;
  const dy = line.y1 - line.y0;
  const length = Math.sqrt(dx * dx + dy * dy);
  return new Matrix(step * dx, step * dy, -dy / length, dx / length, line.x0 + t0 * dx, line.y0 + t0 * dy);
}

/**
 * The fill that draws `gradient` on Pixi's canvas text: a pattern of its
 * strip, `strip` (the texture of `drawGradientStrip`'s canvas), laid along
 * the line. Pixi's canvas text hands the 2D pattern the inverse of the
 * matrix `setTransform` is given (pinned by `textGradient.test.ts`), so the
 * pattern is given the inverse of the matrix it is to have.
 */
export function gradientPatternFill(gradient: SeeThroughGradient, strip: Texture): FillPattern {
  const pattern = new FillPattern(strip);
  pattern.setTransform(gradientStripMatrix(gradient).invert());
  return pattern;
}
