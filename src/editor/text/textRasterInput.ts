/**
 * A text item and its layout (`layoutText`) as the text rasteriser's content
 * (`TextRasterContent`): its glyph runs with the pens today's Pixi texts draw
 * them at, the paints, outline, shadow, underlines and strikethroughs, and the
 * box all of its ink stays inside. Nothing here depends on the resolution;
 * `textRasterGeometry` and `rasteriseText` take it from there.
 *
 * Every run stands for one of today's Pixi texts (`PixiItemLayer`): all of
 * plain text, or one fragment of tagged text. What Pixi works out for such a
 * text is worked out here the way Pixi does it, from the same measurements
 * (`TextMeasure`): its ascent from the ink of "|ÉqÅM", its line height and the
 * shift that centres the font in it, each line's alignment, the steps of a
 * letter-spaced line, and the padding its texture gets (`measureInkOverhang`),
 * which places the texture on the texel grid.
 *
 * Like `layoutText`, it reads the font registry through the font declaration
 * (`getRenderableCanvasFontDeclaration`): the raster key counts the typeface's
 * registrations for that.
 */
import { shadowPaintOf } from '../color/shadowPaint';
import type { TextCanvasItem } from '../document/documentTypes';
import { getRenderableCanvasFontDeclaration } from '../fonts/fontStyles';
import { outlineBox } from './contourOutline';
import { graphemePenOffsets, graphemes } from './graphemes';
import type { TextLayout } from './layoutText';
import { capCentredBaseline, capHeightOf, pixiFirstBaseline } from './textBaseline';
import type { TextDecorationBox } from './textDecoration';
import {
  INK_MARGIN_PER_FONT_SIZE,
  INK_MARGIN_PX,
  measureInkOverhang,
  rasterPaddingForOverhang,
} from './textInkOverhang';
import type { RasterShadow, RasterTextLayout, TextRunMetrics } from './textInkOverhang';
import { richTextRunItem, wrapLikePixi } from './textMeasurement';
import { resolveTextPaint } from './textPaint';
import type { ResolvedTextPaint } from './textPaint';
import type {
  TextRasterBox,
  TextRasterColor,
  TextRasterContent,
  TextRasterDraw,
  TextRasterGlyphRun,
  TextRasterLine,
  TextRasterOutline,
  TextRasterPaint,
  TextRasterRect,
  TextRasterShadow,
  TextRasterStroke,
} from './textRasterTypes';
import type { TextMeasure } from './types';

/**
 * Decision 14, off: glyph gradients are painted with opaque stops, as Pixi
 * paints them today (its text gradients drop the stops' alpha), while the
 * gradients of underlines and strikethroughs keep it. On, glyph stops keep
 * their alpha too. Turning it on changes saved documents with see-through
 * glyph gradients; it is the owner's to flip.
 */
export const TEXT_GRADIENT_STOP_ALPHA = false;

/** Pixi's `CanvasTextMetrics.METRICS_STRING + BASELINE_SYMBOL` ("|ÉqÅM"): the ink it takes a font's ascent and descent from. */
export const PIXI_METRICS_TEXT = String.fromCharCode(0x7c, 0xc9, 0x71, 0xc5, 0x4d);

/** The capital whose ink measures the cap height (see `textBaseline`). */
const CAP_HEIGHT_GLYPH = 'H';

const HEX_COLOR = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i;

/** `value` as data: '#rrggbb' and its alpha, from '#rrggbb' or '#rrggbbaa'; any other form as it is, opaque. */
export function textRasterColor(value: string): TextRasterColor {
  const trimmed = value.trim();
  if (!HEX_COLOR.test(trimmed)) return { rgb: trimmed, alpha: 1 };
  const alpha = trimmed.length === 9 ? Number.parseInt(trimmed.slice(7), 16) / 255 : 1;
  return { rgb: trimmed.slice(0, 7).toLowerCase(), alpha };
}

/** A resolved paint as the rasteriser paints it; `stopAlpha` false makes a gradient's stops opaque. */
function rasterPaint(paint: ResolvedTextPaint, stopAlpha: boolean): TextRasterPaint {
  if (paint.kind === 'solid') return { kind: 'solid', color: textRasterColor(paint.color) };
  const stop = (value: string) => {
    const color = textRasterColor(value);
    return stopAlpha ? color : { rgb: color.rgb, alpha: 1 };
  };
  return { kind: 'linear', from: paint.from, to: paint.to, start: stop(paint.start), end: stop(paint.end) };
}

/** The ascent and descent Pixi places a font's lines by (`CanvasTextMetrics.measureFont`, `measureText`). */
interface PixiFont {
  ascent: number;
  descent: number;
  fontSize: number;
}

function pixiFont(item: TextCanvasItem, measure: TextMeasure): PixiFont {
  const ink = measure.measureInk(item, PIXI_METRICS_TEXT);
  // A font that measures as nothing counts as all ascent.
  if (ink.ascent + ink.descent === 0) return { ascent: item.fontSize, descent: 0, fontSize: item.fontSize };
  return { ascent: ink.ascent, descent: ink.descent, fontSize: ink.ascent + ink.descent };
}

/** The width Pixi aligns a line by (`CanvasTextMetrics._measureText`): its advance or its ink, whichever is wider, with the letter spacing. */
function pixiLineWidth(item: TextCanvasItem, text: string, measure: TextMeasure): number {
  let advance = measure.measureWidth(item, text);
  let ink = measure.measureInkWidth(item, text);
  if (advance > 0) {
    const spacing = (graphemes(text).length - 1) * item.letterSpacing;
    advance += spacing;
    ink += spacing;
  }
  return Math.max(advance, ink);
}

/** How far Pixi moves a line right to align it (`CanvasTextGenerator._getAlignmentOffset`). */
function alignmentOffset(lineWidth: number, alignWidth: number, align: string): number {
  if (align === 'right') return alignWidth - lineWidth;
  if (align === 'center') return (alignWidth - lineWidth) / 2;
  return 0;
}

/** The draws of a line: in one piece, or one grapheme at a time when it is letter-spaced. */
function drawsOf(item: TextCanvasItem, text: string, measure: TextMeasure): TextRasterDraw[] {
  if (item.letterSpacing === 0) return [{ text, advance: 0 }];
  return graphemePenOffsets(text, item.letterSpacing, (part) => measure.measureWidth(item, part));
}

/** Today's text shadow as Pixi's text style has it (angle and distance), or null without one (`pixiDropShadowOf`). */
function textShadowOf(item: TextCanvasItem): (TextRasterShadow & { pixi: RasterShadow; distance: number }) | null {
  const s = item.shadow;
  const paint = s ? shadowPaintOf(s) : null;
  if (!s || !paint || !(s.blur > 0 || s.offsetX !== 0 || s.offsetY !== 0) || !(paint.alpha > 0)) return null;
  const angle = Math.atan2(s.offsetY, s.offsetX);
  const distance = Math.sqrt(s.offsetX * s.offsetX + s.offsetY * s.offsetY);
  return {
    color: { rgb: textRasterColor(paint.color).rgb, alpha: paint.alpha },
    offsetX: s.offsetX,
    offsetY: s.offsetY,
    blur: s.blur,
    pixi: { offsetX: Math.cos(angle) * distance, offsetY: Math.sin(angle) * distance, blur: s.blur },
    distance,
  };
}

/** One of today's Pixi texts, as `measureTextRasterPadding` sees it. */
interface PixiText {
  item: TextCanvasItem;
  lines: string[];
  lineWidths: number[];
  font: PixiFont;
  lineHeight: number;
  align: 'left' | 'center' | 'right';
  wordWrap: boolean;
  wordWrapWidth: number;
}

/**
 * The size Pixi measures `text` at with an outline `strokeWidth` wide and a
 * shadow `shadowDistance` from it (`CanvasTextMetrics.measureText`), and the
 * padding it then gets (`measureTextRasterPadding`).
 */
function pixiTexture(
  text: PixiText,
  strokeWidth: number,
  shadow: RasterShadow | undefined,
  shadowDistance: number,
  measure: TextMeasure,
): { width: number; height: number; room: number } {
  const maxLineWidth = Math.max(0, ...text.lineWidths);
  const alignWidth =
    text.wordWrap && text.align !== 'left' ? Math.max(maxLineWidth, text.wordWrapWidth) : maxLineWidth;
  const width = alignWidth + strokeWidth + shadowDistance;
  const height =
    Math.max(text.lineHeight, text.font.fontSize + strokeWidth) +
    (text.lines.length - 1) * text.lineHeight +
    shadowDistance;
  const measureRun = (run: string): TextRunMetrics => {
    const ink = measure.measureInk(text.item, run);
    return {
      width: measure.measureWidth(text.item, run),
      inkLeft: ink.left,
      inkRight: ink.right,
      inkAscent: ink.ascent,
      inkDescent: ink.descent,
    };
  };
  const layout: RasterTextLayout = {
    lines: text.lines,
    lineWidths: text.lineWidths,
    maxLineWidth,
    lineHeight: text.lineHeight,
    fontAscent: text.font.ascent,
    fontHeight: text.font.fontSize,
    width,
    height,
    align: text.align,
    wordWrap: text.wordWrap,
    wordWrapWidth: text.wordWrapWidth,
    letterSpacing: text.item.letterSpacing,
    strokeWidth,
  };
  const room = rasterPaddingForOverhang(
    measureInkOverhang(layout, measureRun, graphemes, shadow),
    text.item.fontSize,
  );
  return { width, height, room };
}

/** Grows `box` to hold `other`. */
function union(box: TextRasterBox | null, other: TextRasterBox): TextRasterBox {
  if (!box) return { ...other };
  const left = Math.min(box.x, other.x);
  const top = Math.min(box.y, other.y);
  const right = Math.max(box.x + box.width, other.x + other.width);
  const bottom = Math.max(box.y + box.height, other.y + other.height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function grown(box: TextRasterBox, by: number): TextRasterBox {
  return { x: box.x - by, y: box.y - by, width: box.width + 2 * by, height: box.height + 2 * by };
}

/**
 * The content of `item`, laid out as `layout` (`layoutText` with `measure`).
 * `outline` is where the glyph part of the outline comes from, which the
 * caller decides (`wantsVectorOutline`); it is ignored where the item has no
 * outline.
 */
export function textRasterInput(
  item: TextCanvasItem,
  layout: TextLayout,
  measure: TextMeasure,
  outline: TextRasterOutline,
): TextRasterContent {
  const strokePaint = layout.stroke;
  const stroke: TextRasterStroke | null = strokePaint
    ? { width: strokePaint.width, rgb: strokePaint.color, alpha: strokePaint.alpha, outline }
    : null;
  const strokeWidth = stroke?.width ?? 0;
  const shadowed = textShadowOf(item);
  const shadow: TextRasterShadow | null = shadowed
    ? { color: shadowed.color, offsetX: shadowed.offsetX, offsetY: shadowed.offsetY, blur: shadowed.blur }
    : null;

  // Pixi reads a line height of 0 as "the font's own"; the stage gives it the smallest that is not.
  const lineHeight = item.fontSize * item.lineHeight || Number.EPSILON;
  const capHeight = capHeightOf(
    { actualBoundingBoxAscent: measure.measureInk(item, CAP_HEIGHT_GLYPH).ascent },
    item.fontSize,
  );
  const itemBox: TextDecorationBox = { x: 0, y: 0, width: layout.box.width, height: layout.box.height };
  const contentWidth = Math.max(1, layout.box.width - item.padding.left - item.padding.right);

  const runs: TextRasterGlyphRun[] = [];
  // All of the ink so far, without the margin.
  const ink: { box: TextRasterBox | null } = { box: null };
  const halfStroke = strokeWidth / 2;

  /** A run of `runItem`, with the ink of its draws added to `ink`. */
  const addRun = (
    runItem: TextCanvasItem,
    text: PixiText,
    placement: { left: number; snapLeft: boolean; top: number },
    lines: TextRasterLine[],
    paint: TextRasterPaint,
    fillShadow: boolean,
  ): { width: number; height: number } => {
    const { font } = text;
    const lineShift = lineHeight - font.fontSize < 0 ? 0 : (lineHeight - font.fontSize) / 2;
    const baselineShift =
      capCentredBaseline(lineHeight, capHeight) - pixiFirstBaseline(font.ascent, font.descent, lineHeight);
    const fill = pixiTexture(
      text,
      0,
      fillShadow ? shadowed?.pixi : undefined,
      fillShadow ? (shadowed?.distance ?? 0) : 0,
      measure,
    );
    const strokeRoom = stroke ? pixiTexture(text, strokeWidth, undefined, 0, measure).room : null;

    // The ink of every draw, from where the run is placed: its left, and the
    // top of its line box moved down by the baseline shift.
    let runInk: TextRasterBox | null = null;
    for (const line of lines) {
      let x = line.offset;
      const baseline = line.index * lineHeight + font.ascent + lineShift;
      for (const draw of line.draws) {
        const reach = measure.measureInk(runItem, draw.text);
        if (reach.left + reach.right > 0 || reach.ascent + reach.descent > 0) {
          const drawn = {
            x: x - reach.left,
            y: baseline - reach.ascent,
            width: reach.left + reach.right,
            height: reach.ascent + reach.descent,
          };
          runInk = union(runInk, grown(drawn, stroke?.outline.kind === 'browser' ? halfStroke : 0));
        }
        x += draw.advance;
      }
    }
    if (runInk) {
      ink.box = union(ink.box, { ...runInk, x: runInk.x + placement.left, y: runInk.y + placement.top + baselineShift });
    }

    runs.push({
      font: getRenderableCanvasFontDeclaration(runItem),
      left: placement.left,
      snapLeft: placement.snapLeft,
      top: placement.top,
      baselineShift,
      room: fill.room,
      strokeRoom,
      ascent: font.ascent,
      lineHeight,
      lineShift,
      lines,
      ink: runInk,
      paint,
    });
    return fill;
  };

  let texture: TextRasterContent['texture'] = null;

  if (layout.rule === 'plain') {
    // Pixi draws no line for a blank last paragraph, which the layout counts.
    let count = layout.lines.length;
    const last = layout.lines[count - 1];
    if (count > 1 && last.fragments.length === 0) {
      const widths = (text: string) => ({ advance: measure.measureWidth(item, text), ink: measure.measureInkWidth(item, text) });
      if (wrapLikePixi(item, contentWidth, widths).blankLastParagraph !== null) count -= 1;
    }
    const drawn = layout.lines.slice(0, count);
    if (drawn.some((line) => line.fragments.length > 0)) {
      const lineWidths = drawn.map((line) => line.width);
      const alignWidth = Math.max(contentWidth, Math.max(0, ...lineWidths));
      const lines = drawn.flatMap((line, index): TextRasterLine[] => {
        const fragment = line.fragments[0];
        if (!fragment) return [];
        return [{ index, offset: alignmentOffset(line.width, alignWidth, item.align), draws: drawsOf(item, fragment.text, measure) }];
      });
      const pixiText: PixiText = {
        item,
        lines: drawn.map((line) => line.fragments[0]?.text ?? ''),
        lineWidths,
        font: pixiFont(item, measure),
        lineHeight,
        align: item.align as PixiText['align'],
        wordWrap: true,
        wordWrapWidth: contentWidth,
      };
      // Without an outline, the shadow is cast inside the fill's own texture, which grows for it.
      texture = addRun(
        item,
        pixiText,
        { left: item.padding.left, snapLeft: false, top: layout.lines[0].top },
        lines,
        rasterPaint(resolveTextPaint(item, null, itemBox), TEXT_GRADIENT_STOP_ALPHA),
        stroke === null,
      );
    }
  } else {
    for (const line of layout.lines) {
      for (const fragment of line.fragments) {
        const runItem = richTextRunItem(item, fragment.run);
        const box: TextDecorationBox = {
          x: line.left + fragment.x,
          y: line.top,
          width: fragment.width,
          height: layout.lineHeight,
        };
        const paint = fragment.run.paint
          ? resolveTextPaint(item, fragment.run.paint, box)
          : resolveTextPaint(item, null, itemBox);
        addRun(
          runItem,
          {
            item: runItem,
            lines: [fragment.text],
            lineWidths: [pixiLineWidth(runItem, fragment.text, measure)],
            font: pixiFont(runItem, measure),
            lineHeight,
            align: 'left',
            wordWrap: false,
            wordWrapWidth: contentWidth,
          },
          { left: line.left + fragment.x, snapLeft: true, top: line.top },
          [{ index: 0, offset: 0, draws: drawsOf(runItem, fragment.text, measure) }],
          rasterPaint(paint, TEXT_GRADIENT_STOP_ALPHA),
          false,
        );
      }
    }
  }

  const decorations: TextRasterRect[] = layout.decorations.map((rect) => {
    const paint = rect.paint ? resolveTextPaint(item, rect.paint, rect.paintBox) : resolveTextPaint(item, null, itemBox);
    ink.box = union(ink.box, grown(rect, halfStroke));
    // Decoration gradients keep their stops' alpha, as Pixi's Graphics do.
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, paint: rasterPaint(paint, true) };
  });

  if (stroke?.outline.kind === 'contours') {
    for (const shape of stroke.outline.shapes) {
      const box = outlineBox(shape, strokeWidth);
      ink.box = union(ink.box, { x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top });
    }
  }

  return {
    runs,
    decorations,
    stroke,
    shadow,
    // Plain text casts its blurred shadow from the glyphs, tagged and decorated text once from all of its ink: as today.
    shadowCast: layout.rule === 'plain' ? 'glyphs' : 'silhouette',
    ink: runs.length > 0 && ink.box ? grown(ink.box, INK_MARGIN_PX + INK_MARGIN_PER_FONT_SIZE * item.fontSize) : null,
    texture: layout.rule === 'plain' ? texture : null,
  };
}
