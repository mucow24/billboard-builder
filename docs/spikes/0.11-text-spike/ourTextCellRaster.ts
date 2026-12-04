/**
 * Step 0.11's prototype rasteriser (docs/spikes/0.11-text-spike.md). Reference
 * code for the spike only: nothing in the app imports it, and the proof kit
 * bundles it on its own (`npm run proof:text-cells -- --ours <this file>`).
 *
 * A record, frozen as it was at commit 7835dae, when the spike's numbers were
 * measured. It is not type-checked or linted (no tsconfig includes docs/, and
 * lint ignores docs/spikes), and it imports from src/ as src was then: it may
 * no longer build against today's src. To run it again, check out 7835dae.
 *
 * It draws one text item into one 2D canvas: shadow, outline and fill, bottom
 * to top, with the same font strings and the same `fillText` and `strokeText`
 * calls at the same positions as Pixi's layout of the item. What it takes from
 * the stage is the layout the stage already computed for Pixi: where each
 * Pixi text sits (x, y), its padding, and the style values that say how to lay
 * it out (font, wrap width, line height, letter spacing, alignment). Everything
 * inside a text it works out for itself with a 2D canvas: the lines (the
 * app's port of Pixi's word wrap), the line widths, the ascent Pixi measures a
 * font by, alignment, and the pen positions. Paints come from the item for
 * text without tags, and from the fragment's style for tagged text.
 *
 * Options (see `makeRasteriser`) switch the shadow route and the two rules
 * decisions 9 and 10 ask about.
 */
import { computeGradientEndpoints } from '../../../src/editor/rendering/geometry/gradientGeometry';
import { graphemes } from '../../../src/editor/rendering/graphemes';
import { shadowPaintOf } from '../../../src/editor/rendering/stage/shadowPaint';
import type { PixiTextInput, TextCellInput, TextCellRaster } from '../../../src/editor/rendering/stage/textCellRaster';
import {
  breakLinesLikePixi,
  pixiTokenKind,
  pixiTokenWidth,
  textBlockTop,
  tokenizeLikePixi,
  withoutTrailingSpaces,
} from '../../../src/editor/rendering/textLineBreaking';
import { textStrokeOf } from '../../../src/editor/rendering/textStroke';

export interface SpikeOptions {
  /** 'silhouette': one cast from an opaque silhouette (the design). 'pixi': Pixi's own off-canvas cast, per line. */
  shadow: 'silhouette' | 'pixi';
  /** Decision 9: block height for vertical alignment, today's whole px or the exact one the SVG uses. */
  valign: 'today' | 'exact';
  /** Decision 10: today's first baseline (with the whole-texel remainder) or the cap-centred one exactly. */
  baseline: 'today' | 'exact';
  /**
   * 'local': each Pixi text's lines drawn at the positions Pixi computes inside
   * its own texture, under a transform of a whole number of texels and the
   * resolution. 'item': pens in item px under one transform for the canvas.
   */
  coords: 'local' | 'item';
  /** Grow the canvas to hold all the ink, not only Pixi's textures. */
  ink: boolean;
  /** 'blocks': whole blocks of 16 texels. 'pow2': powers of two, as Pixi pools its canvases. */
  size: 'blocks' | 'pow2';
  /** Fills over an outline or shadow: drawn straight onto the canvas, or each on a layer composited after. */
  fills: 'direct' | 'layer';
  /** Report decisions 9 to 11 on `window` (the native shift tests draw large scratch canvases). */
  diagnostics: boolean;
}

/** Pixi's text style, by way of the proof kit's types (only the stage may name Pixi). */
type TextStyle = PixiTextInput['style'];

const DEFAULTS: SpikeOptions = { shadow: 'silhouette', valign: 'today', baseline: 'today', coords: 'local', ink: true, size: 'blocks', fills: 'direct', diagnostics: true };

/** Pixi's `CanvasTextMetrics.METRICS_STRING + BASELINE_SYMBOL`: "|", E acute, "q", A ring, "M". */
const METRICS_STRING = String.fromCharCode(0x7c, 0xc9, 0x71, 0xc5, 0x4d);
const GENERIC_FAMILIES = ['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui'];
/** Canvas origin and size are whole blocks of this many texels from the fill texture's origin. */
const BLOCK = 16;

type Context = CanvasRenderingContext2D;

interface FontProperties {
  ascent: number;
  descent: number;
  fontSize: number;
}

/** One Pixi text laid out the way `CanvasTextMetrics.measureText` and `CanvasTextGenerator` do. */
export interface PieceLayout {
  piece: PixiTextInput;
  role: 'shadow' | 'stroke' | 'fill';
  font: string;
  fontMatches: boolean;
  lines: string[];
  /** Lines the app counts: Pixi's, plus a blank last paragraph (`withBlankLastParagraph`). */
  appLineCount: number;
  lineWidths: number[];
  lineHeight: number;
  fontProperties: FontProperties;
  letterSpacing: number;
  padding: number;
  halfStroke: number;
  /** Texture size in texels, before Pixi pools it. */
  textureWidth: number;
  textureHeight: number;
  /** Pen of each line in item px (where `fillText` puts the text), before any decision-9/10 change. */
  pens: Array<{ x: number; y: number }>;
  /** The same pens in px inside the text's own texture, computed in the order Pixi computes them. */
  local: Array<{ x: number; y: number }>;
}

const fontCache = new Map<string, FontProperties>();
let measuring: Context | null = null;

function measuringContext(): Context {
  if (!measuring) {
    const context = document.createElement('canvas').getContext('2d');
    if (!context) throw new Error('spike: no 2D context');
    measuring = context;
  }
  return measuring;
}

function newCanvas(width: number, height: number): { canvas: HTMLCanvasElement; context: Context } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('spike: no 2D context');
  return { canvas, context };
}

/** Port of Pixi's `fontStringFromTextStyle`, on a copy of the family list. */
function fontString(style: TextStyle): string {
  const size = typeof style.fontSize === 'number' ? `${style.fontSize}px` : String(style.fontSize);
  const families = (Array.isArray(style.fontFamily) ? [...style.fontFamily] : String(style.fontFamily).split(',')).map(
    (name) => {
      const family = name.trim();
      return /(["'])[^'"]+\1/.test(family) || GENERIC_FAMILIES.includes(family) ? family : `"${family}"`;
    },
  );
  return `${style.fontStyle} ${style.fontVariant} ${style.fontWeight} ${size} ${families.join(',')}`;
}

/** Port of `CanvasTextMetrics.measureFont`: the ink of METRICS_STRING. */
function measureFont(font: string): FontProperties {
  const cached = fontCache.get(font);
  if (cached) return cached;
  const context = measuringContext();
  context.font = font;
  const metrics = context.measureText(METRICS_STRING);
  const ascent = metrics.actualBoundingBoxAscent ?? 0;
  const descent = metrics.actualBoundingBoxDescent ?? 0;
  const properties = { ascent, descent, fontSize: ascent + descent };
  fontCache.set(font, properties);
  return properties;
}

/** Port of `CanvasTextMetrics._measureText` without native letter spacing. */
function measureLine(context: Context, text: string, letterSpacing: number): number {
  const metrics = context.measureText(text);
  let width = metrics.width;
  let inkWidth = (metrics.actualBoundingBoxRight ?? 0) + (metrics.actualBoundingBoxLeft ?? 0);
  if (width > 0) {
    const between = (graphemes(text).length - 1) * letterSpacing;
    width += between;
    inkWidth += between;
  }
  return Math.max(width, inkWidth);
}

function finite(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) ? value : 0;
}

function roleOf(style: TextStyle): PieceLayout['role'] {
  const fill = style._fill as { alpha: number; fill: unknown } | undefined;
  const noFill = !fill || (fill.alpha === 0 && !fill.fill);
  if (noFill && style.dropShadow) return 'shadow';
  if (noFill && (style._stroke?.width ?? 0) > 0) return 'stroke';
  return 'fill';
}

function nextPow2(value: number): number {
  let v = Math.max(1, Math.ceil(value - 1e-6));
  v -= 1;
  v |= v >>> 1;
  v |= v >>> 2;
  v |= v >>> 4;
  v |= v >>> 8;
  v |= v >>> 16;
  return v + 1;
}

export function layOutPiece(piece: PixiTextInput, resolution: number): PieceLayout {
  const { style } = piece;
  const font = fontString(style);
  const measured = measureFont(font);
  const fontProperties =
    measured.fontSize === 0 ? { ascent: style.fontSize, descent: 0, fontSize: style.fontSize } : measured;
  const context = measuringContext();
  context.font = font;
  context.letterSpacing = '0px';
  const letterSpacing = style.letterSpacing;
  const text = piece.text || ' ';

  const tokenWidths = new Map<string, number>();
  const widthOf = (token: string): number => {
    let width = tokenWidths.get(token);
    if (width === undefined) {
      const metrics = context.measureText(token);
      const ink = finite(metrics.actualBoundingBoxLeft) + finite(metrics.actualBoundingBoxRight);
      width = pixiTokenWidth({ advance: metrics.width, ink }, graphemes(token).length, letterSpacing);
      tokenWidths.set(token, width);
    }
    return width;
  };
  const wrap = style.wordWrap
    ? breakLinesLikePixi(tokenizeLikePixi(text), style.wordWrapWidth, letterSpacing, pixiTokenKind, widthOf)
    : { lines: text.split(/\r\n|\r|\n/).map((line) => [line]), blankLastParagraph: null };
  // Pixi's word wrap drops the spaces a line ends with; without wrapping it keeps them.
  const lines = wrap.lines.map((tokens) => (style.wordWrap ? withoutTrailingSpaces(tokens.join('')) : tokens.join('')));
  const lineWidths = lines.map((line) => measureLine(context, line, letterSpacing));
  const maxLineWidth = Math.max(0, ...lineWidths);

  const strokeWidth = style._stroke?.width ?? 0;
  const halfStroke = strokeWidth / 2;
  const lineHeight = (style.lineHeight || fontProperties.fontSize) + style.leading;
  const alignWidth = style.wordWrap ? Math.max(style.wordWrapWidth, maxLineWidth) : maxLineWidth;
  const shadowDistance = style.dropShadow ? style.dropShadow.distance : 0;
  const measuredWidth =
    (style.wordWrap && style.align !== 'left' ? Math.max(maxLineWidth, style.wordWrapWidth) : maxLineWidth) +
    strokeWidth +
    shadowDistance;
  const measuredHeight =
    Math.max(style.lineHeight || fontProperties.fontSize, fontProperties.fontSize + strokeWidth) +
    (lines.length - 1) * lineHeight +
    shadowDistance;
  const padding = style.padding;
  const shift = lineHeight - fontProperties.fontSize < 0 ? 0 : (lineHeight - fontProperties.fontSize) / 2;

  const offsetOf = (index: number) =>
    style.align === 'right'
      ? alignWidth - lineWidths[index]
      : style.align === 'center'
        ? (alignWidth - lineWidths[index]) / 2
        : 0;
  const pens = lines.map((_, index) => ({
    x: piece.x + halfStroke + offsetOf(index),
    y: piece.y + halfStroke + index * lineHeight + fontProperties.ascent + shift,
  }));
  // As `_renderTextToCanvas` does it: linePositionX/Y, then the padding.
  const local = lines.map((_, index) => {
    let x = halfStroke;
    const y = halfStroke + index * lineHeight + fontProperties.ascent + shift;
    x += offsetOf(index);
    return { x: x + padding, y: y + padding };
  });

  return {
    piece,
    role: roleOf(style),
    font,
    fontMatches: font === (style as unknown as { _fontString: string })._fontString,
    lines,
    appLineCount: lines.length + (wrap.blankLastParagraph ? 1 : 0),
    lineWidths,
    lineHeight,
    fontProperties,
    letterSpacing,
    padding,
    halfStroke,
    textureWidth: Math.ceil(Math.ceil(Math.max(1, measuredWidth) + padding * 2) * resolution),
    textureHeight: Math.ceil(Math.ceil(Math.max(1, measuredHeight) + padding * 2) * resolution),
    pens,
    local,
  };
}

/** The ink of each line of a text, in texels from the fill texture's origin, with a texel to spare. */
function inkBoxes(
  layout: PieceLayout,
  rect: { left: number; top: number },
  resolution: number,
): Array<{ left: number; top: number; right: number; bottom: number }> {
  const context = measuringContext();
  context.font = layout.font;
  context.letterSpacing = '0px';
  const reach = layout.halfStroke + 1 / resolution;
  return layout.lines.map((line, index) => {
    const metrics = context.measureText(line);
    const spacing = Math.max(0, (graphemes(line).length - 1) * layout.letterSpacing);
    const pen = layout.local[index];
    return {
      left: rect.left + Math.floor((pen.x - finite(metrics.actualBoundingBoxLeft) - reach) * resolution),
      top: rect.top + Math.floor((pen.y - finite(metrics.actualBoundingBoxAscent) - reach) * resolution),
      right: rect.left + Math.ceil((pen.x + finite(metrics.actualBoundingBoxRight) + spacing + reach) * resolution),
      bottom: rect.top + Math.ceil((pen.y + finite(metrics.actualBoundingBoxDescent) + reach) * resolution),
    };
  });
}

/** Port of `CanvasTextGenerator._drawLetterSpacing` without word spacing. */
export function drawLine(context: Context, text: string, x: number, y: number, letterSpacing: number, stroke: boolean): void {
  context.letterSpacing = '0px';
  const draw = (piece: string, at: number) => (stroke ? context.strokeText(piece, at, y) : context.fillText(piece, at, y));
  if (letterSpacing === 0) {
    draw(text, x);
    return;
  }
  const parts = graphemes(text);
  let position = x;
  let previousWidth = context.measureText(text).width;
  for (let index = 0; index < parts.length; index += 1) {
    draw(parts[index], position);
    const rest = parts.slice(index + 1).join('');
    const currentWidth = context.measureText(rest).width;
    position += previousWidth - currentWidth + letterSpacing;
    previousWidth = currentWidth;
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  return [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16)) as [number, number, number];
}

function rgbaString(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** A colour without its alpha, as Pixi writes text gradient stops (`Color.toHex`). */
function opaque(hex: string): string {
  return hex.length >= 7 ? hex.slice(0, 7) : hex;
}

function pixiHexa(color: number, alpha: number): string {
  const rgb = color.toString(16).padStart(6, '0');
  return `#${rgb}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, '0')}`;
}

type Paint = string | CanvasGradient;

/** The fill of a fragment of tagged text, from its Pixi style. */
export function stylePaint(context: Context, layout: PieceLayout, local: boolean): Paint {
  const fill = layout.piece.style._fill as {
    color: number;
    alpha: number;
    fill: { start: { x: number; y: number }; end: { x: number; y: number }; colorStops: Array<{ offset: number; color: string }> } | null;
  };
  if (!fill.fill) return pixiHexa(fill.color, fill.alpha);
  const originX = local ? 0 : layout.piece.x - layout.padding;
  const originY = local ? 0 : layout.piece.y - layout.padding;
  const { start, end, colorStops } = fill.fill;
  const gradient = context.createLinearGradient(start.x + originX, start.y + originY, end.x + originX, end.y + originY);
  for (const stop of colorStops) gradient.addColorStop(stop.offset, opaque(stop.color));
  return gradient;
}

/** What the decisions need, reported back to the spike's spec. */
export interface SpikeDiagnostics {
  fontMismatch: string[];
  lineCount: number;
  oursTexels: { width: number; height: number };
  /** Each Pixi text's texture in this canvas's texels. */
  pixiRects: Array<{ left: number; top: number; width: number; height: number }>;
  pixiTexels: Array<{ role: string; width: number; height: number; pooledWidth: number; pooledHeight: number }>;
  decision9: { valign: string; todayHeight: number; exactHeight: number; shiftPx: number } | null;
  decision10: { shiftPx: number; shiftTexels: number } | null;
  nativeShift9: string | null;
  nativeShift10: string | null;
}

declare global {
  interface Window {
    __SPIKE_LAST__?: SpikeDiagnostics;
  }
}

/**
 * How a line drawn `dy` px lower differs from the line itself, rasterised
 * natively at `resolution` with the pen's sub-texel phase: 'same', '+1 texel'
 * or '-1 texel' (the rows moved whole), or 'resampled max N' otherwise.
 */
function nativeShift(font: string, text: string, device: { x: number; y: number }, dy: number, resolution: number, fontSize: number): string {
  if (dy === 0) return 'same';
  const width = Math.ceil((text.length * fontSize + 2 * fontSize) * resolution);
  const height = Math.ceil(fontSize * 3 * resolution);
  const draw = (offset: number) => {
    const { canvas, context } = newCanvas(width, height);
    const phaseX = device.x - Math.floor(device.x);
    const phaseY = device.y - Math.floor(device.y);
    context.setTransform(resolution, 0, 0, resolution, 0, 0);
    context.font = font;
    context.fillStyle = '#000000';
    context.fillText(text, (phaseX + fontSize * resolution) / resolution, (phaseY + 2 * fontSize * resolution) / resolution + offset);
    return { data: context.getImageData(0, 0, width, height).data, canvas };
  };
  const a = draw(0).data;
  const b = draw(dy).data;
  const rowBytes = width * 4;
  const shifted = (rows: number) => {
    for (let index = 0; index < a.length; index += 1) {
      const source = index - rows * rowBytes;
      const expected = source >= 0 && source < a.length ? a[source] : 0;
      if (b[index] !== expected) return false;
    }
    return true;
  };
  if (shifted(0)) return 'same';
  if (shifted(1)) return '+1 texel';
  if (shifted(-1)) return '-1 texel';
  let max = 0;
  for (let index = 3; index < a.length; index += 4) max = Math.max(max, Math.abs(a[index] - b[index]));
  return `resampled max ${max}`;
}

export function makeRasteriser(overrides: Partial<SpikeOptions> = {}) {
  const options = { ...DEFAULTS, ...overrides };

  return function rasteriseTextCell({ item, pixiTexts }: TextCellInput): TextCellRaster | null {
    if (pixiTexts.length === 0) return null;
    const resolution = pixiTexts[0].resolution;
    const layouts = pixiTexts.map((piece) => layOutPiece(piece, resolution));
    const fills = layouts.filter((layout) => layout.role === 'fill');
    const anchor = fills[0] ?? layouts[layouts.length - 1];
    const tagged = /<[a-z/]/i.test(item.text) || item.underline || item.strikethrough;

    // The fill texture's origin, in texels: the canvas is on its grid.
    const fx = (anchor.piece.x - anchor.padding) * resolution;
    const fy = (anchor.piece.y - anchor.padding) * resolution;
    const rects = layouts.map((layout) => ({
      left: Math.round((layout.piece.x - layout.padding) * resolution - fx),
      top: Math.round((layout.piece.y - layout.padding) * resolution - fy),
      width: layout.textureWidth,
      height: layout.textureHeight,
    }));
    // The canvas covers every Pixi texture and, with `ink`, all the ink the
    // lines have (Pixi's texture cuts off ink past its own edges).
    const boxes = rects.map((r) => ({ left: r.left, top: r.top, right: r.left + r.width, bottom: r.top + r.height }));
    if (options.ink) {
      layouts.forEach((layout, index) => boxes.push(...inkBoxes(layout, rects[index], resolution)));
    }
    const left = Math.floor(Math.min(...boxes.map((b) => b.left)) / BLOCK) * BLOCK;
    const top = Math.floor(Math.min(...boxes.map((b) => b.top)) / BLOCK) * BLOCK;
    let right = Math.ceil(Math.max(...boxes.map((b) => b.right)) / BLOCK) * BLOCK;
    let bottom = Math.ceil(Math.max(...boxes.map((b) => b.bottom)) / BLOCK) * BLOCK;
    if (options.size === 'pow2') {
      right = left + nextPow2(right - left);
      bottom = top + nextPow2(bottom - top);
    }
    const width = right - left;
    const height = bottom - top;
    const rectOf = new Map(layouts.map((layout, index) => [layout, rects[index]]));
    const local = options.coords === 'local';
    // 'item': item px to this canvas's texels, with the sub-texel phase of
    // Pixi's texture. 'local': a text's own texture px to this canvas's texels.
    const transform = (context: Context, layout: PieceLayout = anchor) => {
      const rect = rectOf.get(layout)!;
      if (local) context.setTransform(resolution, 0, 0, resolution, rect.left - left, rect.top - top);
      else context.setTransform(resolution, 0, 0, resolution, -(fx + left), -(fy + top));
    };
    const penOf = (layout: PieceLayout, index: number) => (local ? layout.local[index] : layout.pens[index]);

    // Decisions 9 and 10: how far the text moves under the other rule.
    let dy = 0;
    let decision9: SpikeDiagnostics['decision9'] = null;
    let decision10: SpikeDiagnostics['decision10'] = null;
    if (!tagged && fills.length === 1) {
      const lineHeightPx = item.fontSize * item.lineHeight;
      const verticalPadding = item.padding.top + item.padding.bottom;
      const exactHeight = anchor.appLineCount * lineHeightPx;
      const todayHeight = Math.ceil(verticalPadding + exactHeight) - verticalPadding;
      const boxHeight = item.height * item.scaleY;
      const shift9 = textBlockTop(item, boxHeight, exactHeight) - textBlockTop(item, boxHeight, todayHeight);
      decision9 = { valign: item.verticalAlign, todayHeight, exactHeight, shiftPx: shift9 };

      const context = measuringContext();
      context.font = anchor.font;
      const capHeight = context.measureText('H').actualBoundingBoxAscent;
      const styleLineHeight = anchor.piece.style.lineHeight;
      const { ascent, descent } = anchor.fontProperties;
      const pixiFirst = ascent + Math.max(0, (styleLineHeight - (ascent + descent)) / 2);
      const wanted = (styleLineHeight + capHeight) / 2 - pixiFirst;
      const snapped = Math.round(wanted * resolution) / resolution;
      decision10 = { shiftPx: wanted - snapped, shiftTexels: (wanted - snapped) * resolution };
      if (options.valign === 'exact') dy += shift9;
      if (options.baseline === 'exact') dy += wanted - snapped;
    }

    const { canvas, context } = newCanvas(width, height);
    const strokePaint = textStrokeOf(item);

    const drawPieces = (
      target: Context,
      pieces: PieceLayout[],
      mode: 'stroke' | 'fill',
      paint: (layout: PieceLayout) => Paint,
      lift = 0,
    ) => {
      for (const layout of pieces) {
        transform(target, layout);
        target.font = layout.font;
        target.textBaseline = 'alphabetic';
        if (mode === 'stroke') {
          const stroke = layout.piece.style._stroke;
          target.lineWidth = stroke.width;
          target.miterLimit = stroke.miterLimit;
          target.lineJoin = stroke.join;
          target.lineCap = stroke.cap;
          target.strokeStyle = paint(layout);
        } else {
          target.fillStyle = paint(layout);
        }
        layout.lines.forEach((line, index) => {
          const pen = penOf(layout, index);
          drawLine(target, line, pen.x, pen.y + dy - lift, layout.letterSpacing, mode === 'stroke');
        });
      }
    };
    // Every pen lands where the fill's does: a stroke text's half-stroke shift
    // inside its texture is undone by its position (`strokedTextPlacement`).

    const strokeLayer = layouts.filter((layout) => layout.role === 'stroke');
    const shadowLayer = layouts.find((layout) => layout.role === 'shadow') ?? null;
    const shadowInFill = fills.find((layout) => layout.piece.style.dropShadow) ?? null;
    const shadowSource = shadowLayer ?? shadowInFill;

    // (1) Shadow.
    if (shadowSource) {
      const drop = shadowSource.piece.style.dropShadow;
      const paint = tagged ? null : shadowPaintOf(item.shadow);
      const color = paint ? paint.color : '#000000';
      const offsetX = tagged ? Math.cos(drop.angle) * drop.distance : item.shadow.offsetX;
      const offsetY = tagged ? Math.sin(drop.angle) * drop.distance : item.shadow.offsetY;
      // With an outline Pixi casts at full strength and makes the whole text see-through.
      const castAlpha = shadowLayer ? 1 : (paint?.alpha ?? drop.alpha);
      const layerAlpha = shadowLayer ? shadowLayer.piece.alpha : 1;
      const casters = shadowLayer ? [shadowLayer] : fills;
      const black = () => '#000000';
      const cast = newCanvas(width, height);

      if (options.shadow === 'silhouette') {
        const silhouette = newCanvas(width, height);
        for (const layout of casters) {
          if ((layout.piece.style._stroke?.width ?? 0) > 0) drawPieces(silhouette.context, [layout], 'stroke', black);
          drawPieces(silhouette.context, [layout], 'fill', black);
        }
        const away = width * 2 + 64;
        cast.context.shadowColor = rgbaString(color, castAlpha);
        cast.context.shadowBlur = drop.blur * resolution;
        cast.context.shadowOffsetX = offsetX * resolution + away;
        cast.context.shadowOffsetY = offsetY * resolution;
        cast.context.drawImage(silhouette.canvas, -away, 0);
      } else {
        // Pixi's route: each line drawn off the canvas, its shadow moved back on.
        for (const layout of casters) {
          const pooledHeight = nextPow2(layout.textureHeight);
          let lift = Math.ceil(Math.max(1, pooledHeight) + layout.padding * 2);
          // Room this canvas has above Pixi's: keep the source glyphs off it in whole steps of 8 px.
          const above = (Math.round((layout.piece.y - layout.padding) * resolution - fy) - top) / resolution;
          if (above > 0) lift += 8 * Math.ceil((above + 1) / 8);
          transform(cast.context, layout);
          cast.context.shadowColor = rgbaString(color, castAlpha);
          cast.context.shadowBlur = drop.blur * resolution;
          // Pixi's own arithmetic (`_setupDropShadow`): angle and distance, not the item's offsets.
          const distance = drop.distance * resolution;
          cast.context.shadowOffsetX = Math.cos(drop.angle) * distance;
          cast.context.shadowOffsetY = Math.sin(drop.angle) * distance + lift * resolution;
          // Pixi strokes then fills each line in turn.
          const strokeWidth = layout.piece.style._stroke?.width ?? 0;
          layout.lines.forEach((line, index) => {
            const pen = penOf(layout, index);
            cast.context.font = layout.font;
            cast.context.fillStyle = '#000000';
            cast.context.strokeStyle = '#000000';
            if (strokeWidth > 0) {
              const stroke = layout.piece.style._stroke;
              cast.context.lineWidth = stroke.width;
              cast.context.miterLimit = stroke.miterLimit;
              cast.context.lineJoin = stroke.join;
              cast.context.lineCap = stroke.cap;
              drawLine(cast.context, line, pen.x, pen.y + dy - lift, layout.letterSpacing, true);
            }
            drawLine(cast.context, line, pen.x, pen.y + dy - lift, layout.letterSpacing, false);
          });
        }
      }
      context.globalAlpha = layerAlpha;
      context.drawImage(cast.canvas, 0, 0);
      context.globalAlpha = 1;
    }

    // (2) Outline: opaque on a scratch canvas, composited once with its alpha.
    if (strokeLayer.length > 0) {
      const scratch = newCanvas(width, height);
      const strokeColor = (layout: PieceLayout) => {
        if (!tagged && strokePaint) return `${strokePaint.color}ff`;
        const stroke = layout.piece.style._stroke as unknown as { color: number; alpha: number };
        return pixiHexa(stroke.color, stroke.alpha);
      };
      drawPieces(scratch.context, strokeLayer, 'stroke', strokeColor);
      context.globalAlpha = tagged || !strokePaint ? strokeLayer[0].piece.alpha : strokePaint.alpha;
      context.drawImage(scratch.canvas, 0, 0);
      context.globalAlpha = 1;
    }

    // (3) Fills.
    const itemPaint = (layout: PieceLayout): Paint => {
      if (!item.gradientEnabled) return item.fill;
      const ends = computeGradientEndpoints(item, item.width * item.scaleX, item.height * item.scaleY);
      if (!ends) return item.fill;
      // In 'local' space the box starts where Pixi's gradient has it (`buildPixiGradient`'s origin).
      const ox = local ? layout.padding - layout.piece.x : 0;
      const oy = local ? layout.padding - layout.piece.y : 0;
      const gradient = measuringContext().createLinearGradient(ends.x0 + ox, ends.y0 + oy, ends.x1 + ox, ends.y1 + oy);
      gradient.addColorStop(0, opaque(item.fill));
      gradient.addColorStop(1, opaque(item.secondaryFill));
      return gradient;
    };
    if (options.fills === 'layer' && (strokeLayer.length > 0 || shadowLayer)) {
      // Each fill on a canvas of its own, composited as Pixi's texts are. (A
      // shadow inside the fill's own text is on the fill's canvas in Pixi too.)
      for (const layout of fills) {
        const layer = newCanvas(width, height);
        drawPieces(layer.context, [layout], 'fill', tagged ? (l) => stylePaint(layer.context, l, local) : itemPaint);
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.globalAlpha = layout.piece.alpha;
        context.drawImage(layer.canvas, 0, 0);
      }
    } else {
      for (const layout of fills) {
        context.globalAlpha = layout.piece.alpha;
        drawPieces(context, [layout], 'fill', tagged ? (l) => stylePaint(context, l, local) : itemPaint);
      }
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = 1;

    const firstLine = options.diagnostics ? (anchor.lines[0] ?? '') : '';
    const firstPen = { x: anchor.local[0].x * resolution, y: anchor.local[0].y * resolution };
    if (options.diagnostics) window.__SPIKE_LAST__ = {
      fontMismatch: layouts.filter((layout) => !layout.fontMatches).map((layout) => layout.font),
      lineCount: anchor.lines.length,
      oursTexels: { width, height },
      pixiRects: rects.map((rect) => ({ left: rect.left - left, top: rect.top - top, width: rect.width, height: rect.height })),
      pixiTexels: layouts.map((layout) => ({
        role: layout.role,
        width: layout.textureWidth,
        height: layout.textureHeight,
        pooledWidth: nextPow2(layout.textureWidth),
        pooledHeight: nextPow2(layout.textureHeight),
      })),
      decision9,
      decision10,
      nativeShift9:
        decision9 && firstLine
          ? nativeShift(anchor.font, firstLine, firstPen, decision9.shiftPx, resolution, item.fontSize)
          : null,
      nativeShift10:
        decision10 && firstLine
          ? nativeShift(anchor.font, firstLine, firstPen, decision10.shiftPx, resolution, item.fontSize)
          : null,
    };

    // x and y on the texel grid the proof kit pairs on (it rounds Pixi's origin
    // the same way); exactX and exactY are where a sprite of it goes on the stage.
    return {
      canvas,
      x: (Math.round(fx) + left) / resolution,
      y: (Math.round(fy) + top) / resolution,
      resolution,
      exactX: (fx + left) / resolution,
      exactY: (fy + top) / resolution,
    } as TextCellRaster;
  };
}

export const rasteriseTextCell = makeRasteriser();
