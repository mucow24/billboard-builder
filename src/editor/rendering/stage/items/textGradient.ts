import { CanvasTextMetrics, Color, FillGradient, Matrix, TextStyle } from 'pixi.js';
import type { Texture, TextStyleOptions } from 'pixi.js';

import type { GradientFillItem } from '../../../document/documentTypes';
import { computeGradientEndpoints } from '../../../color/gradientLine';
import { computeGradientTextureMatrix } from '../../../geometry/gradientGeometry';
import { getMaxTextureSize } from '../../../geometry/rasterCaps';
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
  return line ? pixiGradientAlong(line, item.fill, item.secondaryFill) : null;
}

/**
 * `buildPixiGradient`'s gradient from `from` to `to` along `line`. It has no
 * colour strip yet: Pixi would build one for every gradient it is given, and
 * never free it (B29). Whoever shows it lends it the strip of its colours
 * first (`withColourStrip`).
 */
function pixiGradientAlong(line: GradientLine, from: string, to: string): FillGradient {
  // Pixi mirrors a gradient whose line runs right-and-up or left-and-down
  // when it builds the texture that shapes are filled with. So the texture is
  // built from a plain left-to-right line, which Pixi gets right, and then
  // laid along the real line with our own matrix. Text does not use the
  // texture: it reads `start` and `end`, which are set to the real line after.
  const grad = new FillGradient(gradientOptions(from, to));
  grad.start = { x: line.x0, y: line.y0 };
  grad.end = { x: line.x1, y: line.y1 };
  const m = computeGradientTextureMatrix(line, GRADIENT_TEXTURE_SIZE);
  grad.transform = new Matrix(m.a, m.b, m.c, m.d, m.tx, m.ty);
  return grad;
}

/** What a gradient's colour strip is known by: its two colours. */
export const colourStripKey = (gradient: FillGradient) => JSON.stringify(gradient.colorStops.map((stop) => stop.color));

/**
 * `gradient` with the colour strip of its colours from `strips`
 * (`useColourStrips`), borrowed as shapes borrow theirs (`useGradientStrip`),
 * or null where that strip is not made yet (the render before the layout
 * effect, never painted).
 */
export function withColourStrip(
  gradient: FillGradient,
  strips: ReadonlyMap<string, { texture: Texture }> | null,
): FillGradient | null {
  const strip = strips?.get(colourStripKey(gradient));
  if (!strip) return null;
  gradient.texture = strip.texture;
  return gradient;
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
// See-through gradients on text
// ---------------------------------------------------------------------------

/**
 * A text gradient with a see-through colour, as data. Pixi's canvas text
 * writes a `FillGradient`'s stops without their alpha (`getCanvasFillStyle`),
 * so such a text is drawn with the gradient's colours made opaque
 * (`seeThroughColours`) and faded by an alpha mask: a sprite of a strip that
 * holds the gradient's alpha as grey (`drawGradientStrip`), laid along the line
 * (`gradientMaskTransform`). A pattern paint would keep the alpha too, but
 * Chrome draws the soft edges of glyphs differently under it. The strip's
 * texture is made and freed by `PixiTextContent`, never in render.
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
 * it always has, and a see-through gradient for `PixiTextContent` to mask
 * otherwise. `text`, `style` and `padding` are the text's, to measure the
 * texture the mask must cover. Null without a gradient line.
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

/** The colours of `gradient` made opaque, as Pixi's gradient along its line: what the masked text is filled with. */
export function seeThroughColours(gradient: SeeThroughGradient): FillGradient {
  const opaque = (color: string) => Color.shared.setValue(color).toHex();
  return pixiGradientAlong(gradient.line, opaque(gradient.from), opaque(gradient.to));
}

/** Texels the strip keeps past each end of the texture's span. */
const STRIP_MARGIN = 2;
/**
 * The longest strip, in texels, and never longer than the GPU takes a texture
 * (`getMaxTextureSize`): past it the strip has fewer texels than the screen
 * has pixels along the line. Each texel then covers more of the line; the
 * matrix uses the same step, so the strip stays on the line, and the linear
 * ramp sampled between texels comes out the same but for rounding.
 */
const MAX_STRIP_TEXELS = 16_384;

/**
 * The strip of `gradient`, one texel high, `texels` long. Its texel `u` lies
 * on the line at `t = origin + (start + u) * step` (0 at the line's start, 1
 * at its end), `step` being a device pixel along the line (more for a strip at
 * its longest), and `origin` being
 * where the texture's top left lies along it. The texture's corners project
 * between texels `STRIP_MARGIN` and `texels - STRIP_MARGIN`.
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
    span / (Math.min(MAX_STRIP_TEXELS, getMaxTextureSize()) - STRIP_MARGIN * 2 - 2),
  );
  const texelsAlong = along.map((t) => (t - origin) / step);
  const start = Math.floor(Math.min(...texelsAlong)) - STRIP_MARGIN;
  const texels = Math.ceil(Math.max(...texelsAlong)) + STRIP_MARGIN - start;
  return { origin, step, start, texels };
}

/**
 * The mask's strip of `gradient`: opaque grey, as light as the gradient is
 * opaque, drawn with the 2D canvas's own gradient (which pads its ends); null
 * without a canvas. Pixi's alpha mask multiplies by the mask's red channel
 * times its alpha, so the strip is opaque and its grey is the alpha.
 */
export function drawGradientStrip(gradient: SeeThroughGradient): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const { origin, step, start, texels } = gradientStrip(gradient);
  const canvas = document.createElement('canvas');
  canvas.width = texels;
  canvas.height = 1;
  const context = canvas.getContext('2d');
  if (!context) return null;
  const grey = (color: string) => {
    const level = Math.round(Color.shared.setValue(color).alpha * 255);
    return `rgb(${level}, ${level}, ${level})`;
  };
  const ramp = context.createLinearGradient(-origin / step - start, 0, (1 - origin) / step - start, 0);
  ramp.addColorStop(0, grey(gradient.from));
  ramp.addColorStop(1, grey(gradient.to));
  context.fillStyle = ramp;
  context.fillRect(0, 0, texels, 1);
  return canvas;
}

/**
 * Where the mask's sprite goes, in px of the text's texture: strip texels
 * along the line, the strip's one row stretched across it far enough to cover
 * the whole texture.
 */
export function gradientMaskTransform(gradient: SeeThroughGradient): {
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
} {
  const { step, start } = gradientStrip(gradient);
  const { line, width, height } = gradient;
  const dx = line.x1 - line.x0;
  const dy = line.y1 - line.y0;
  const length = Math.sqrt(dx * dx + dy * dy);
  const across = 2 * Math.hypot(width, height);
  // The strip's texel 0 at `start` along the line from the texture's top left; its row centred on that point.
  return {
    x: start * step * dx + (dy / length) * (across / 2),
    y: start * step * dy - (dx / length) * (across / 2),
    rotation: Math.atan2(dy, dx),
    scaleX: step * length,
    scaleY: across,
  };
}

