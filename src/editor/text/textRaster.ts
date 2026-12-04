/**
 * The text rasteriser: draws a text item's content (`textRasterInput`) into a
 * 2D canvas, on the geometry `textRasterGeometry` works out, where Pixi's texts
 * drew it before step A7. See `docs/design/a6-rasteriser-types.md`.
 *
 * Layers, bottom to top:
 *
 * 1. The stroke layer, on a working canvas of its own, opaque: every run's
 *    outline (the browser's `strokeText`, or from the glyphs' contours where
 *    faked bold needs it, `drawContourOutline`), then the outline of every
 *    underline and strikethrough.
 * 2. The shadow, when there is one, on a working canvas of its own, faded
 *    once by the shadow colour's alpha. A blurred shadow of plain text
 *    (`shadowCast` 'glyphs') is cast from the glyphs as Pixi casts it, one
 *    cast per `strokeText` and `fillText` (per grapheme where letter-spaced),
 *    the outline cast from the browser's stroke even where it is drawn from
 *    contours; the casts are opaque, so where they overlap they merge before
 *    the fade. A blurred shadow of tagged or decorated text ('silhouette') is
 *    cast once from a silhouette of all of the ink, as the stage's
 *    `richTextShadow` did before A7. Both are drawn off the canvas so that only the
 *    shadow shows. An unblurred shadow is the ink drawn again, moved by the
 *    offset, in the shadow's colour.
 * 3. The stroke layer, faded once by the outline colour's alpha.
 * 4. The fills of the glyphs, then of the underlines and strikethroughs.
 *
 * It never measures text: everything it needs is in the content. The stage
 * shows what it draws as one sprite per text item (`PixiTextSprite`).
 */
import { drawContourOutline } from './contourOutline';
import { textLinePen, textRasterGeometry, textRunFrame } from './textRasterGeometry';
import type { TextRunFrame } from './textRasterGeometry';
import type {
  TextRasterColor,
  TextRasterContent,
  TextRasterContext,
  TextRasterEnv,
  TextRasterGeometry,
  TextRasterGlyphRun,
  TextRasterLayers,
  TextRasterPaint,
  TextRasterSettings,
} from './textRasterTypes';
import { TEXT_STROKE_JOIN } from './textStroke';

/** The miter limit Pixi strokes text with (its default stroke style). Joins are round, so it shows nowhere. */
const STROKE_MITER_LIMIT = 10;

/** What the silhouette and the shadow's ink are drawn in: only their coverage counts. */
const SOLID = '#000000';

const HEX_RGB = /^#[0-9a-f]{6}$/i;

/**
 * A colour as the canvas is given it, as Pixi writes it today. A solid paint
 * keeps its alpha, `#rrggbbaa` (Pixi's `toHexa`). A gradient stop is
 * `#rrggbb` where it is opaque (Pixi's `toHex`, which every glyph gradient
 * stop is while `TEXT_GRADIENT_STOP_ALPHA` is off) and `#rrggbbaa` where it is
 * not (a decoration's). A colour stored in another form is given as it is.
 */
export function rasterCss(color: TextRasterColor, use: 'solid' | 'stop'): string {
  if (!HEX_RGB.test(color.rgb)) return color.rgb;
  const rgb = color.rgb.toLowerCase();
  if (use === 'stop' && color.alpha >= 1) return rgb;
  const alpha = Math.round(Math.min(1, Math.max(0, color.alpha)) * 255);
  return `${rgb}${alpha.toString(16).padStart(2, '0')}`;
}

/** The canvas paint of `paint`, whose px of the item are `(x, y)` in the space it is drawn in. */
function canvasPaint(context: TextRasterContext, paint: TextRasterPaint, x: number, y: number): string | CanvasGradient {
  if (paint.kind === 'solid') return rasterCss(paint.color, 'solid');
  const gradient = context.createLinearGradient(paint.from.x - x, paint.from.y - y, paint.to.x - x, paint.to.y - y);
  gradient.addColorStop(0, rasterCss(paint.start, 'stop'));
  gradient.addColorStop(1, rasterCss(paint.end, 'stop'));
  return gradient;
}

/** Give a working canvas's memory back now, not when it is collected. */
function free(context: TextRasterContext): void {
  context.canvas.width = 0;
  context.canvas.height = 0;
}

/** Every state property the drawing relies on, as it wants them. */
function ready(context: TextRasterContext): void {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'source-over';
  context.textBaseline = 'alphabetic';
  context.letterSpacing = '0px';
  context.lineJoin = TEXT_STROKE_JOIN;
  context.lineCap = TEXT_STROKE_JOIN;
  context.miterLimit = STROKE_MITER_LIMIT;
  context.shadowColor = 'rgba(0, 0, 0, 0)';
  context.shadowBlur = 0;
  context.shadowOffsetX = 0;
  context.shadowOffsetY = 0;
}

/** Where things go on one canvas of `geometry`. */
class Placement {
  /** Texels of the first run's texture start, on the item's texel grid. */
  private readonly anchorX: number;
  private readonly anchorY: number;

  constructor(
    private readonly content: TextRasterContent,
    readonly geometry: TextRasterGeometry,
  ) {
    const frame = textRunFrame(content.runs[0], geometry.resolution, null);
    this.anchorX = frame.x * geometry.resolution;
    this.anchorY = frame.y * geometry.resolution;
  }

  /** Draw in px of the item, moved `dx`, `dy` texels. */
  item(context: TextRasterContext, dx = 0, dy = 0): void {
    const r = this.geometry.resolution;
    context.setTransform(r, 0, 0, r, this.geometry.anchor.x - this.anchorX + dx, this.geometry.anchor.y - this.anchorY + dy);
  }

  /** The texel a texture at `frame` starts on: whole texels from the first run's, as the proof kit lays Pixi's textures. */
  private texel(frame: TextRunFrame): { x: number; y: number } {
    const r = this.geometry.resolution;
    return {
      x: Math.round(frame.x * r - this.anchorX) + this.geometry.anchor.x,
      y: Math.round(frame.y * r - this.anchorY) + this.geometry.anchor.y,
    };
  }

  /** Draw in px of `frame`, the texture of a run, under a transform of the resolution and whole texels only. */
  run(context: TextRasterContext, frame: TextRunFrame, dx = 0, dy = 0): void {
    const r = this.geometry.resolution;
    const at = this.texel(frame);
    context.setTransform(r, 0, 0, r, at.x + dx, at.y + dy);
  }

  /** The texel the contour outline's px of the item start from: (0, 0) of the canvas. */
  get originTexels(): { x: number; y: number } {
    return { x: this.anchorX - this.geometry.anchor.x, y: this.anchorY - this.geometry.anchor.y };
  }

  get frames(): { run: TextRasterGlyphRun; fill: TextRunFrame; stroke: TextRunFrame | null }[] {
    const r = this.geometry.resolution;
    const width = this.content.stroke?.width ?? null;
    return this.content.runs.map((run) => ({
      run,
      fill: textRunFrame(run, r, null),
      stroke: width === null ? null : textRunFrame(run, r, width),
    }));
  }
}

/** Draw every line of `run` in its texture `frame`, filled or stroked with the paint already set. */
function drawRun(context: TextRasterContext, run: TextRasterGlyphRun, frame: TextRunFrame, mode: 'fill' | 'stroke'): void {
  context.font = run.font;
  for (const line of run.lines) {
    const pen = textLinePen(run, line, frame);
    let x = pen.x;
    for (const draw of line.draws) {
      if (mode === 'fill') context.fillText(draw.text, x, pen.y);
      else context.strokeText(draw.text, x, pen.y);
      x += draw.advance;
    }
  }
}

/** Outline every run with the browser's stroke, and every decoration, in `color`, moved `dx`, `dy` texels. */
function strokeBrowser(
  context: TextRasterContext,
  content: TextRasterContent,
  placement: Placement,
  color: string,
  dx: number,
  dy: number,
): void {
  const stroke = content.stroke;
  if (!stroke) return;
  context.strokeStyle = color;
  context.lineWidth = stroke.width;
  if (stroke.outline.kind === 'browser') {
    for (const { run, stroke: frame } of placement.frames) {
      if (!frame) continue;
      placement.run(context, frame, dx, dy);
      drawRun(context, run, frame, 'stroke');
    }
  }
  strokeDecorations(context, content, placement, color, dx, dy);
}

function strokeDecorations(
  context: TextRasterContext,
  content: TextRasterContent,
  placement: Placement,
  color: string,
  dx: number,
  dy: number,
): void {
  const stroke = content.stroke;
  if (!stroke || content.decorations.length === 0) return;
  placement.item(context, dx, dy);
  context.strokeStyle = color;
  context.lineWidth = stroke.width;
  context.lineJoin = TEXT_STROKE_JOIN;
  for (const rect of content.decorations) context.strokeRect(rect.x, rect.y, rect.width, rect.height);
}

/** The stroke layer: every outline, opaque. */
function drawStrokeLayer(
  content: TextRasterContent,
  placement: Placement,
  env: TextRasterEnv,
): TextRasterContext | null {
  const stroke = content.stroke;
  if (!stroke) return null;
  const { width, height } = placement.geometry;
  const layer = env.scratch(width, height);
  ready(layer);
  const color = rasterCss({ rgb: stroke.rgb, alpha: 1 }, 'solid');
  if (stroke.outline.kind === 'contours') {
    const piece = env.scratch(width, height);
    const inside = env.scratch(width, height);
    const origin = placement.originTexels;
    drawContourOutline(
      layer,
      piece,
      inside,
      stroke.outline.shapes,
      stroke.width,
      { resolution: placement.geometry.resolution, x: origin.x, y: origin.y },
      stroke.rgb,
      (d) => env.path(d),
    );
    free(piece);
    free(inside);
    strokeDecorations(layer, content, placement, color, 0, 0);
  } else {
    strokeBrowser(layer, content, placement, color, 0, 0);
  }
  return layer;
}

/** Fill every run and decoration: in its paint, or with `color` given, all in that colour. */
function drawFills(
  context: TextRasterContext,
  content: TextRasterContent,
  placement: Placement,
  color: string | null,
  dx: number,
  dy: number,
): void {
  for (const { run, fill: frame } of placement.frames) {
    placement.run(context, frame, dx, dy);
    context.fillStyle = color ?? canvasPaint(context, run.paint, frame.x, frame.y);
    drawRun(context, run, frame, 'fill');
  }
  if (content.decorations.length === 0) return;
  placement.item(context, dx, dy);
  for (const rect of content.decorations) {
    context.fillStyle = color ?? canvasPaint(context, rect.paint, 0, 0);
    context.fillRect(rect.x, rect.y, rect.width, rect.height);
  }
}

/** All of the ink in `SOLID`, moved `dx`, `dy` texels: the stroke layer as it is drawn, or stroked again where it can be. */
function drawInk(
  context: TextRasterContext,
  content: TextRasterContent,
  placement: Placement,
  strokeLayer: TextRasterContext | null,
  dx: number,
  dy: number,
): void {
  if (strokeLayer && content.stroke) {
    if (content.stroke.outline.kind === 'contours' || (dx === 0 && dy === 0)) {
      context.setTransform(1, 0, 0, 1, dx, dy);
      context.drawImage(strokeLayer.canvas, 0, 0);
    } else {
      strokeBrowser(context, content, placement, SOLID, dx, dy);
    }
  }
  drawFills(context, content, placement, SOLID, dx, dy);
}

/** The shadow, faded by its alpha, onto `context`. */
function drawShadow(
  context: TextRasterContext,
  content: TextRasterContent,
  placement: Placement,
  strokeLayer: TextRasterContext | null,
  env: TextRasterEnv,
): void {
  const shadow = content.shadow;
  if (!shadow) return;
  const { width, height, resolution } = placement.geometry;
  const layer = env.scratch(width, height);
  ready(layer);
  const offsetX = shadow.offsetX * resolution;
  const offsetY = shadow.offsetY * resolution;
  const color = rasterCss({ rgb: shadow.color.rgb, alpha: 1 }, 'solid');

  // The ink is drawn this far off the canvas, so that only its shadow shows.
  const away = width * 2 + 64;
  if (shadow.blur > 0 && content.shadowCast === 'glyphs') {
    // Cast from the glyphs, one cast per draw as Pixi casts it, opaque on the
    // shadow's own canvas: casts that overlap merge there before the one fade.
    // The outline casts from the browser's stroke, as Pixi's outlined text
    // does, also where the outline itself is drawn from the glyphs' contours.
    layer.shadowColor = color;
    layer.shadowBlur = shadow.blur * resolution;
    layer.shadowOffsetX = offsetX + away;
    layer.shadowOffsetY = offsetY;
    const stroke = content.stroke;
    if (stroke) {
      layer.strokeStyle = SOLID;
      layer.lineWidth = stroke.width;
      for (const { run, stroke: frame } of placement.frames) {
        if (!frame) continue;
        placement.run(layer, frame, -away, 0);
        drawRun(layer, run, frame, 'stroke');
      }
      strokeDecorations(layer, content, placement, SOLID, -away, 0);
    }
    drawFills(layer, content, placement, SOLID, -away, 0);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = shadow.color.alpha;
    context.drawImage(layer.canvas, 0, 0);
  } else if (shadow.blur > 0) {
    // One cast from the silhouette of all of the ink.
    drawInk(layer, content, placement, strokeLayer, 0, 0);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.shadowColor = color;
    context.shadowBlur = shadow.blur * resolution;
    context.shadowOffsetX = offsetX + away;
    context.shadowOffsetY = offsetY;
    context.globalAlpha = shadow.color.alpha;
    context.drawImage(layer.canvas, -away, 0);
    context.shadowColor = 'rgba(0, 0, 0, 0)';
    context.shadowBlur = 0;
    context.shadowOffsetX = 0;
    context.shadowOffsetY = 0;
  } else {
    // The ink again, moved by the offset, in the shadow's colour.
    drawInk(layer, content, placement, strokeLayer, offsetX, offsetY);
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.globalCompositeOperation = 'source-in';
    layer.fillStyle = color;
    layer.fillRect(0, 0, width, height);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = shadow.color.alpha;
    context.drawImage(layer.canvas, 0, 0);
  }
  context.globalAlpha = 1;
  free(layer);
}

/**
 * Draw `content` at `raster` into `context`, only the layers `layers` asks
 * for: for the proof kit, which compares each with Pixi's. The shadow is
 * always cast from all of the ink. Returns the geometry drawn on, or null
 * where there is nothing to draw. The canvas is sized to the geometry (only
 * where its size differs) and cleared.
 */
export function rasteriseTextLayers(
  content: TextRasterContent,
  raster: TextRasterSettings,
  context: TextRasterContext,
  env: TextRasterEnv,
  layers: TextRasterLayers,
): TextRasterGeometry | null {
  const geometry = textRasterGeometry(content, raster);
  if (!geometry) return null;
  const { canvas } = context;
  if (canvas.width !== geometry.width) canvas.width = geometry.width;
  if (canvas.height !== geometry.height) canvas.height = geometry.height;
  ready(context);
  context.clearRect(0, 0, geometry.width, geometry.height);

  const placement = new Placement(content, geometry);
  const strokeLayer = drawStrokeLayer(content, placement, env);
  if (layers.shadow) drawShadow(context, content, placement, strokeLayer, env);
  if (strokeLayer && content.stroke) {
    if (layers.stroke) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.globalAlpha = content.stroke.alpha;
      context.drawImage(strokeLayer.canvas, 0, 0);
      context.globalAlpha = 1;
    }
    free(strokeLayer);
  }
  if (layers.fill) drawFills(context, content, placement, null, 0, 0);
  context.setTransform(1, 0, 0, 1, 0, 0);
  return geometry;
}

/** Draw all of `content` at `raster` into `context`: shadow, outline and fill. See `rasteriseTextLayers`. */
export function rasteriseText(
  content: TextRasterContent,
  raster: TextRasterSettings,
  context: TextRasterContext,
  env: TextRasterEnv,
): TextRasterGeometry | null {
  return rasteriseTextLayers(content, raster, context, env, { shadow: true, stroke: true, fill: true });
}
