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

/** Texels the strip keeps past each end of the texture's span, so that no corner samples where the repeat joins. */
const STRIP_MARGIN = 2;
/** The longest strip, in texels: past it the strip has fewer texels than the screen has pixels along the line. */
const MAX_STRIP_TEXELS = 16_384;

/**
 * The strip of `gradient`, one texel high, `texels` long. Strip texel `u` (of
 * the endless repeat) lies on the line at `t = origin + u * step` (0 at the
 * line's start, 1 at its end), `step` being a device pixel along the line: the
 * pattern's texel 0 is at the texture's top left (see `gradientStripMatrix`).
 * The texture's corners lie between texels `start + STRIP_MARGIN` and
 * `start + texels - STRIP_MARGIN`, inside one repeat, so the repeat
 * (`'repeat'`, which Pixi hard-codes) never shows.
 */
export function gradientStrip(gradient: SeeThroughGradient): {
  origin: number;
  step: number;
  start: number;
  texels: number;
} {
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
  const origin = along[0];
  const span = Math.max(...along) - Math.min(...along);
  const step = Math.max(
    1 / (Math.sqrt(lengthSquared) * gradient.resolution),
    span / (MAX_STRIP_TEXELS - STRIP_MARGIN * 2 - 2),
  );
  const texelsAlong = along.map((t) => (t - origin) / step);
  const start = Math.floor(Math.min(...texelsAlong)) - STRIP_MARGIN;
  const texels = Math.ceil(Math.max(...texelsAlong)) + STRIP_MARGIN - start;
  return { origin, step, start, texels };
}

/** The strip of `gradient` drawn with the 2D canvas's own gradient, every stop with its alpha; null without a canvas. */
export function drawGradientStrip(gradient: SeeThroughGradient): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const { origin, step, start, texels } = gradientStrip(gradient);
  const canvas = document.createElement('canvas');
  canvas.width = texels;
  canvas.height = 1;
  const context = canvas.getContext('2d');
  if (!context) return null;
  // In strip texels; the 2D gradient pads its end colours past the line by itself.
  const ramp = context.createLinearGradient(-origin / step, 0, (1 - origin) / step, 0);
  ramp.addColorStop(0, Color.shared.setValue(gradient.from).toHexa());
  ramp.addColorStop(1, Color.shared.setValue(gradient.to).toHexa());
  context.fillStyle = ramp;
  // Texel u of the repeat is canvas texel u mod texels: the texels from
  // `start` on, drawn once each, wrapped round the canvas's end.
  const wrap = ((start % texels) + texels) % texels;
  for (const shift of [wrap - start, wrap - start - texels]) {
    context.setTransform(1, 0, 0, 1, shift, 0);
    context.fillRect(start, 0, texels, 1);
  }
  return canvas;
}

/**
 * The matrix that lays the strip of `gradient` along its line: strip texels
 * to px of the text's texture, texel 0 at the texture's top left. Across the
 * line the strip's one row repeats.
 *
 * It has no translation, because the pattern cannot be given one: Pixi hands
 * the 2D pattern its own `Matrix`, whose translation is `tx` and `ty`, and the
 * canvas reads a matrix's translation from `e` and `f` (pinned by
 * `textGradient.test.ts`).
 */
export function gradientStripMatrix(gradient: SeeThroughGradient): Matrix {
  const { step } = gradientStrip(gradient);
  const { line } = gradient;
  const dx = line.x1 - line.x0;
  const dy = line.y1 - line.y0;
  const length = Math.sqrt(dx * dx + dy * dy);
  return new Matrix(step * dx, step * dy, -dy / length, dx / length, 0, 0);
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

