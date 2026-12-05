/**
 * The Pixi texts that draw a text item: their text, style, place and
 * resolution, worked out from the item (`PixiTextContent` shows them).
 */
import { CanvasTextMetrics, TextStyle } from 'pixi.js';
import type { FillGradient } from 'pixi.js';

import type { TextCanvasItem } from '../../../document/documentTypes';
import type { RichTextRun } from '../../../document/richText';
import { shadowPaintOf } from '../../../color/shadowPaint';
import { textFontFamilies } from '../../../fonts/emojiFallback';
import { getDrawnFontItem, getRenderableCombinedFontStyle } from '../../../fonts/fontStyles';
import { clampRasterResolution, getMaxTextureSize } from '../../../geometry/rasterCaps';
import { getRenderBox } from '../../../geometry/renderBox';
import { canvasTextMeasure } from '../../../text/canvasTextMeasurer';
import { measureFirstBaseline, snapOffsetToTexels } from '../../../text/textBaseline';
import { textDecorationRects } from '../../../text/textDecoration';
import type { TextDecorationRect } from '../../../text/textDecoration';
import { measureTextTop } from '../../../text/textHeight';
import { snapPaddingToTexels } from '../../../text/textInkOverhang';
import { alignedLineLeft, textBlockTop, withoutTrailingSpaces } from '../../../text/textLineBreaking';
import { layoutRichTextRuns, richTextRunItem, wrapText } from '../../../text/textMeasurement';
import { strokedTextPlacement, TEXT_STROKE_JOIN, textStrokeOf } from '../../../text/textStroke';
import type { TextStrokePaint } from '../../../text/textStroke';
import type { RichTextShadowInput, ShadowCaster } from './richTextShadow';
import { textGradientFill } from './textGradient';
import type { SeeThroughGradient } from './textGradient';
import { measureTextBaselineShift } from './textBaselineShift';
import { getTextMeasuringContext, measureTextRasterPadding } from './textRasterPadding';

// ---------------------------------------------------------------------------
// Text style builder
// ---------------------------------------------------------------------------

/** The drop shadow of a text item as Pixi's text style has it (angle and distance), or undefined without one. */
function pixiDropShadowOf(item: TextCanvasItem) {
  const s = item.shadow;
  // The colour's own alpha goes into `alpha`, which every text path draws with.
  const paint = s ? shadowPaintOf(s) : null;
  const hasShadow = s && paint && (s.blur > 0 || s.offsetX !== 0 || s.offsetY !== 0) && paint.alpha > 0;
  return hasShadow
    ? {
        alpha: paint.alpha,
        angle: Math.atan2(s.offsetY, s.offsetX),
        blur: s.blur,
        color: paint.color,
        distance: Math.sqrt(s.offsetX * s.offsetX + s.offsetY * s.offsetY),
      }
    : undefined;
}

/** Whether a text item is drawn in layers laid over each other: with an outline or a drop shadow. */
export const hasOutlineOrShadow = (item: TextCanvasItem): boolean =>
  textStrokeOf(item) !== null || pixiDropShadowOf(item) !== undefined;

/**
 * The font of a text item as Pixi's text style has it: `item` itself, or `item`
 * in the style of one of its rich text runs.
 */
function pixiFontStyleOf(item: TextCanvasItem) {
  const effectiveStyle = getRenderableCombinedFontStyle(item);
  return {
    // The family the item is drawn in (its own, or a heavier weight's for its
    // bold), then the emoji fallback for emoji it does not have.
    // A new array each time: Pixi quotes the names in place.
    fontFamily: textFontFamilies(getDrawnFontItem(item).fontFamily),
    fontSize: item.fontSize,
    fontWeight: effectiveStyle.includes('bold') ? ('bold' as const) : ('normal' as const),
    fontStyle: effectiveStyle.includes('italic') ? ('italic' as const) : ('normal' as const),
    letterSpacing: item.letterSpacing,
    // Pixi reads a line height of 0 as "the font's own", so 0 is given as the
    // smallest height that is not: every line then sits on the first.
    lineHeight: item.fontSize * item.lineHeight || Number.EPSILON,
  };
}

/** A paint that shows nothing: for a text drawn for its stroke or its shadow alone. */
export const NO_PAINT = '#00000000';

/**
 * Texels of room every text texture keeps past the ink it measures (B21): at
 * 150% and above, hinting and anti-aliasing reach a texel past the bounds the
 * browser reports, which Pixi's texture cut off where there was no overhang to pad.
 */
const EDGE_TEXELS = 2;

/** One Pixi text of a text layer: the props of a `<pixiText>` and its key. */
export interface PixiTextLayer {
  key: string;
  text: string;
  style: Record<string, unknown>;
  x: number;
  y: number;
  resolution: number;
  alpha: number;
}

/**
 * The stroke of a text item as Pixi's text style has it. Opaque: the Pixi text
 * that draws it is made see-through as a whole instead (`TextStrokePaint.alpha`).
 * With `visible` false it paints nothing and still counts for the drop shadow,
 * which Pixi casts from a text's shape whatever its paints.
 */
function pixiStrokeOf(
  stroke: TextStrokePaint,
  visible = true,
): { color: string; width: number; join: typeof TEXT_STROKE_JOIN; cap: typeof TEXT_STROKE_JOIN } {
  return {
    color: visible ? stroke.color : NO_PAINT,
    width: stroke.width,
    join: TEXT_STROKE_JOIN,
    cap: TEXT_STROKE_JOIN,
  };
}

/** The style of a text item without tags (`plainText`'s lines, not wrapped again): no paint, stroke or shadow. */
function plainTextStyle(item: TextCanvasItem) {
  return { ...pixiFontStyleOf(item), wordWrap: false, align: item.align as 'left' | 'center' | 'right', whiteSpace: 'pre' as const };
}

/**
 * A text item without tags as Pixi is given it: broken into lines by our line
 * breaker (`wrapText`, which the measured height and SVG export use too), each
 * without the spaces it ends in, so Pixi's own wrapping is used nowhere. Pixi
 * aligns the lines inside the widest; `shift` puts that inside the item's box
 * (from its padding, in px; whoever draws it rounds it to whole texels).
 */
function plainText(item: TextCanvasItem): { text: string; shift: number } {
  const contentWidth = Math.max(1, getRenderBox(item).width - item.padding.left - item.padding.right);
  const measure = canvasTextMeasure();
  const widths = (token: string) => ({ advance: measure.measureWidth(item, token), ink: measure.measureInkWidth(item, token) });
  const lines = wrapText(item, contentWidth, widths).lines.map((tokens) => withoutTrailingSpaces(tokens.join('')));
  const text = lines.join('\n');
  const widest = CanvasTextMetrics.measureText(text || ' ', new TextStyle(plainTextStyle(item))).maxLineWidth;
  return { text, shift: alignedLineLeft(item, Math.max(contentWidth, widest), widest) - item.padding.left };
}

/** The drop shadow of a text item where it is see-through, and so cast as one image. */
function seeThroughShadowOf(item: TextCanvasItem) {
  const shadow = pixiDropShadowOf(item);
  return shadow && shadow.alpha < 1 ? shadow : null;
}

/**
 * The see-through drop shadow of a text item without tags, as one image cast
 * from all of its text and outline (`richTextShadow`), or null without one.
 * Pixi casts a text's shadow once for every line it draws, and for every
 * letter with letter spacing, each faded alone: a see-through shadow was
 * darker wherever two of them overlapped (B23).
 */
export function plainTextShadow(
  item: TextCanvasItem,
  requestedResolution: number,
): { input: RichTextShadowInput; alpha: number } | null {
  const shadow = seeThroughShadowOf(item);
  if (!shadow) return null;
  const stroke = textStrokeOf(item);
  const style = { ...plainTextStyle(item), ...(stroke ? { stroke: pixiStrokeOf(stroke) } : {}) };
  const { text, shift } = plainText(item);
  const caster = {
    text,
    style,
    left: item.padding.left + shift,
    lineTop: measureTextTop(item, getRenderBox(item)),
    baselineShift: measureTextBaselineShift(item, style),
  };
  const { angle, distance, blur, color } = shadow;
  return {
    input: { casters: [caster], rects: [], strokeWidth: stroke?.width ?? 0, shadow: { angle, distance, blur, color }, requestedResolution },
    alpha: shadow.alpha,
  };
}

/**
 * The Pixi texts that draw a text item without tags, the lowest first.
 * `requestedResolution` is the resolution the current zoom calls for.
 *
 * Without an outline that is one text, which casts its own drop shadow where
 * the shadow is opaque (a see-through one is `plainTextShadow`'s image). With
 * one (see `textStroke`) there are up to three:
 *
 * - the shadow, cast from the shape of fill and stroke together. Pixi draws
 *   the shadow of the stroke and the shadow of the fill one over the other, so
 *   a see-through shadow would be darker where the two overlap. It is drawn
 *   opaque, and the text made see-through as a whole.
 * - the stroke. Pixi strokes and fills a text line by line, which puts the
 *   stroke of a line on the fill of the line above wherever lines are close.
 *   In a text of its own, every stroke is under every fill.
 * - the fill: the text exactly as it is drawn without an outline.
 */
export function buildTextLayers(item: TextCanvasItem, requestedResolution: number): PixiTextLayer[] {
  const renderBox = getRenderBox(item);

  // A see-through shadow is cast as one image instead (`plainTextShadow`).
  const dropShadow = seeThroughShadowOf(item) ? undefined : pixiDropShadowOf(item);
  const stroke = textStrokeOf(item);

  // Vertical alignment, by the exact height of the lines, as the SVG export has it.
  let textY = measureTextTop(item, renderBox);

  const baseStyle = plainTextStyle(item);
  const layoutStyle = { ...baseStyle, ...(dropShadow && !stroke ? { dropShadow } : {}) };
  const strokeStyle = stroke ? { ...baseStyle, stroke: pixiStrokeOf(stroke) } : null;
  const shadowStyle =
    stroke && dropShadow
      ? { ...baseStyle, stroke: pixiStrokeOf(stroke, false), dropShadow: { ...dropShadow, alpha: 1 } }
      : null;

  // Pixi sizes the text texture from advance widths and the font's ascent and
  // descent, and cuts off ink outside that box: the lean of an italic glyph at
  // the end of a line, a tail left of the first glyph's origin, an accent or a
  // descender beyond the font's own, a stroke under the last line, and a drop
  // shadow wherever it falls past the text (Pixi widens the texture only by the
  // length of the shadow's offset, to the right and downwards). `padding` adds
  // room on all four sides and Pixi shifts the quad back by as much, so the
  // text itself stays where it is.
  const { text, shift } = plainText(item);
  const inkRoom = measureTextRasterPadding(text, layoutStyle);
  const strokeRoom = strokeStyle ? measureTextRasterPadding(text, strokeStyle) : 0;
  const shadowRoom = shadowStyle ? measureTextRasterPadding(text, shadowStyle) : 0;

  // Clamp so the largest texture, the text plus that room on both sides and
  // its stroke, stays under the GPU's MAX_TEXTURE_SIZE — past the cap, glyphs
  // go soft instead of disappearing into a black rect. One resolution for all
  // of the texts: the stroke is rasterised on the texels the fill is.
  const resolution = clampRasterResolution(
    requestedResolution,
    Math.max(item.width, item.height, 1) +
      Math.max(inkRoom, strokeRoom, shadowRoom) * 2 +
      (stroke?.width ?? 0),
    getMaxTextureSize(),
  );

  // Rounded up to whole blocks of texels, so the glyphs are rasterised and
  // mipmapped exactly as they are without padding. (The rounding adds less
  // than a block a side, which the clamp's own margin covers.)
  const padding = snapPaddingToTexels(inkRoom + EDGE_TEXELS / resolution, resolution);

  // Pixi draws the first baseline where the ink of accented capitals puts it;
  // the layer wants its capitals centred in the line box (see `textBaseline`).
  // The whole text is moved by the difference, in whole texels so that the
  // texture is still shown texel for texel. So is the block of centred and
  // right-aligned lines: by up to half a texel from where it would be.
  const textX = item.padding.left + snapOffsetToTexels(shift, resolution);
  textY += snapOffsetToTexels(measureTextBaselineShift(item, baseStyle), resolution);

  // The gradient runs across the item's box, which starts this far into the
  // texture: the padding, less where the text sits inside the box.
  const fill = item.gradientEnabled
    ? textGradientFill(
        item,
        renderBox.width,
        renderBox.height,
        { x: padding - textX, y: padding - textY },
        { text, style: layoutStyle, padding, resolution },
      ) ?? item.fill
    : item.fill;

  /**
   * A text drawn for its stroke or its shadow, moved onto the glyphs of the
   * fill, under a text whose texture reaches `under` past them: on a quad of
   * its own (`strokedTextPlacement`, B36). With how far its own reaches.
   */
  const strokedLayer = (
    key: string,
    style: Record<string, unknown>,
    room: number,
    alpha: number,
    under: number,
  ): { layer: PixiTextLayer; reach: number } => {
    const placement = strokedTextPlacement(room + EDGE_TEXELS / resolution, stroke?.width ?? 0, resolution, under);
    return {
      layer: {
        key,
        text,
        style: { ...style, fill: NO_PAINT, padding: placement.padding },
        x: textX + placement.offset,
        y: textY + placement.offset,
        resolution,
        alpha,
      },
      reach: placement.padding - placement.offset,
    };
  };

  // There is a shadow layer only with a stroke (`shadowStyle`), and it goes under the stroke.
  const strokeLayer = strokeStyle ? strokedLayer('stroke', strokeStyle, strokeRoom, stroke?.alpha ?? 1, padding) : null;
  const shadowLayer =
    shadowStyle && strokeLayer
      ? strokedLayer('shadow', shadowStyle, shadowRoom, dropShadow?.alpha ?? 1, strokeLayer.reach)
      : null;

  return [
    ...(shadowLayer ? [shadowLayer.layer] : []),
    ...(strokeLayer ? [strokeLayer.layer] : []),
    { key: 'fill', text, style: { ...layoutStyle, fill, padding }, x: textX, y: textY, resolution, alpha: 1 },
  ];
}

// ---------------------------------------------------------------------------
// Rich text: one Pixi text per fragment
// ---------------------------------------------------------------------------

/**
 * The Pixi texts that draw a text item with tags, or with an underline or a
 * strikethrough: one per fragment, a piece of one run on one line (see
 * `richTextLayout`). Null where there is no canvas to measure with.
 *
 * Pixi can draw tagged text itself (`tagStyles`), but not this: its tag parser
 * has no way to show a "<" ahead of a tag, and it shifts a gradient by the
 * position of every run. A text per fragment has neither problem. Each takes
 * its position from the layout, its baseline from the item's own font so that
 * bold and regular stand on one line, and the same care for ink and texels as
 * plain text (see `buildTextLayers`).
 *
 * An outline (see `textStroke`) is drawn as texts of its own, all of them
 * under all of the fragments, so that no fragment's stroke falls on its
 * neighbour's fill.
 *
 * A drop shadow is not drawn by the texts at all. A shadow per fragment would
 * be darker wherever two of them overlap, so `shadow` describes one image
 * cast from all of the fragments and their strokes together, which goes under
 * everything else (see `richTextShadow`).
 *
 * Underlines and strikethroughs are not text either: `decorations` are their
 * rectangles (see `textDecoration`), which `TextDecorations` draws and the
 * shadow is cast from as well.
 */
export function buildRichTextFragments(
  item: TextCanvasItem,
  runs: RichTextRun[],
  requestedResolution: number,
): {
  texts: PixiTextLayer[];
  decorations: TextDecorationRect[];
  shadow: { input: RichTextShadowInput; alpha: number } | null;
} | null {
  const context = getTextMeasuringContext();
  if (!context) return null;

  const renderBox = getRenderBox(item);
  const contentWidth = Math.max(1, renderBox.width - item.padding.left - item.padding.right);
  const lineHeight = item.fontSize * item.lineHeight;

  const lines = layoutRichTextRuns(item, runs, contentWidth, context);
  const textTop = textBlockTop(item, renderBox.height, lines.length * lineHeight);
  // As in plain text: lines align inside the box, or inside the widest line
  // when that does not fit the box.
  const alignWidth = Math.max(contentWidth, ...lines.map((line) => line.width));

  const dropShadow = pixiDropShadowOf(item);
  const stroke = textStrokeOf(item);

  const lineOrigins = lines.map((line, lineIndex) => ({
    left: alignedLineLeft(item, alignWidth, line.width),
    top: textTop + lineIndex * lineHeight,
  }));
  // Every fragment stands on the baseline of the item's own font, and so do the lines.
  const decorations = textDecorationRects(item, lines, lineOrigins, measureFirstBaseline(item));

  const fragments = lines.flatMap((line, lineIndex) => {
    const { left: lineLeft, top: lineTop } = lineOrigins[lineIndex];
    return line.fragments.map((fragment, fragmentIndex) => ({
      fragment,
      key: `${lineIndex}:${fragmentIndex}`,
      left: lineLeft + fragment.x,
      lineTop,
    }));
  });

  type PlacedFragment = (typeof fragments)[number];
  type Part = 'stroke' | 'fill';
  const parts: Part[] = [...(stroke ? ['stroke' as const] : []), 'fill'];

  /** The stroke a part's text has. */
  const strokeOf = (part: Part) => (part === 'fill' ? null : stroke);

  /** The style a part of a fragment is laid out and measured with: all of it but fill and padding. */
  const layoutStyleOf = ({ fragment }: PlacedFragment, part: Part) => {
    const partStroke = strokeOf(part);
    return {
      ...pixiFontStyleOf(richTextRunItem(item, fragment.run)),
      wordWrap: false,
      whiteSpace: 'pre' as const,
      ...(partStroke ? { stroke: pixiStrokeOf(partStroke) } : {}),
    };
  };

  /**
   * The Pixi texts of a fragment, by part: its stroke alone, and the fragment
   * itself without one.
   */
  const pixiTextsOf = (placed: PlacedFragment): Partial<Record<Part, PixiTextLayer>> => {
    const measured = parts.map((part) => {
      const layoutStyle = layoutStyleOf(placed, part);
      return { part, layoutStyle, inkRoom: measureTextRasterPadding(placed.fragment.text, layoutStyle) };
    });
    // One resolution for all of a fragment's texts, clamped for the largest of
    // their textures: the stroke is rasterised on the texels the fill is (see
    // `buildTextLayers`).
    const resolution = clampRasterResolution(
      requestedResolution,
      Math.max(placed.fragment.width, lineHeight, 1) +
        Math.max(...measured.map(({ inkRoom }) => inkRoom)) * 2 +
        (stroke?.width ?? 0),
      getMaxTextureSize(),
    );
    // The stroke goes under the fill on a quad of its own (`strokedTextPlacement`, B36).
    const fillRoom = measured.find(({ part }) => part === 'fill')?.inkRoom ?? 0;
    const fillPadding = strokedTextPlacement(fillRoom + EDGE_TEXELS / resolution, 0, resolution).padding;
    return Object.fromEntries(
      measured.map(({ part, layoutStyle, inkRoom }) => [
        part,
        pixiTextOf(placed, part, layoutStyle, inkRoom, resolution, part === 'fill' ? 0 : fillPadding),
      ]),
    );
  };

  const pixiTextOf = (
    { fragment, key, left, lineTop }: PlacedFragment,
    part: Part,
    layoutStyle: ReturnType<typeof layoutStyleOf>,
    inkRoom: number,
    resolution: number,
    under: number,
  ): PixiTextLayer => {
    const partStroke = strokeOf(part);
    // A stroked text is moved back onto the glyphs of the unstroked one.
    const placement = strokedTextPlacement(inkRoom + EDGE_TEXELS / resolution, partStroke?.width ?? 0, resolution, under);
    const padding = placement.padding;

    // `item` gives the baseline wanted, `layoutStyle` where Pixi draws this
    // fragment's font: the difference moves the fragment onto the shared line.
    const x = snapOffsetToTexels(left, resolution);
    const shift = snapOffsetToTexels(measureTextBaselineShift(item, layoutStyle), resolution);
    const y = lineTop + shift;

    const paint = fragment.run.paint;
    let fill: FillGradient | SeeThroughGradient | string = item.fill;
    const texture = { text: fragment.text, style: layoutStyle, padding, resolution };
    if (part !== 'fill') {
      fill = NO_PAINT;
    } else if (paint?.kind === 'color') {
      fill = paint.color;
    } else if (paint?.kind === 'gradient') {
      // Across the fragment's own box, as a layer's gradient runs across the
      // layer's: the fragment's width, and its line box from top to bottom.
      fill =
        textGradientFill(
          {
            fill: paint.start,
            secondaryFill: paint.end,
            gradientEnabled: true,
            gradientAngle: paint.angle,
          },
          fragment.width,
          lineHeight,
          // The line box starts `shift` above the fragment's texture.
          { x: padding, y: padding - shift },
          texture,
        ) ?? paint.start;
    } else if (item.gradientEnabled) {
      // Across the item's box, which starts this far into the fragment's texture.
      fill =
        textGradientFill(item, renderBox.width, renderBox.height, { x: padding - x, y: padding - y }, texture) ??
        item.fill;
    }

    return {
      key: `${part}:${key}`,
      text: fragment.text,
      style: { ...layoutStyle, fill, padding },
      resolution,
      x: x + placement.offset,
      y: y + placement.offset,
      alpha: partStroke?.alpha ?? 1,
    };
  };

  /** A fragment as the shadow is cast from it: its glyphs and its stroke. */
  const shadowCasterOf = (placed: PlacedFragment): ShadowCaster => {
    const style = layoutStyleOf(placed, stroke ? 'stroke' : 'fill');
    return {
      text: placed.fragment.text,
      style,
      left: placed.left,
      lineTop: placed.lineTop,
      baselineShift: measureTextBaselineShift(item, style),
    };
  };

  // Every stroke under every fill.
  const texts = fragments.map(pixiTextsOf);
  return {
    texts: parts.flatMap((part) => texts.flatMap((byPart) => byPart[part] ?? [])),
    decorations,
    shadow:
      dropShadow && fragments.length > 0
        ? {
            input: {
              casters: fragments.map(shadowCasterOf),
              rects: decorations.map(({ x, y, width, height }) => ({ x, y, width, height })),
              strokeWidth: stroke?.width ?? 0,
              shadow: {
                angle: dropShadow.angle,
                distance: dropShadow.distance,
                blur: dropShadow.blur,
                color: dropShadow.color,
              },
              requestedResolution,
            },
            alpha: dropShadow.alpha,
          }
        : null,
  };
}
