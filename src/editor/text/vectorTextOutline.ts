/**
 * The outline of a text whose bold the browser fakes, drawn from the glyphs'
 * own contours.
 *
 * Everywhere else the outline of a text is the 2D canvas's `strokeText` (see
 * `textStroke`). Where a family has no bold file the browser fakes one, and
 * what it then strokes is not the edge of the bold shape. Chromium and WebKit grow the glyphs, and the path they stroke
 * holds the regular outline and both edges of the growth: rings inside every
 * stem. Firefox smears the glyph sideways and strokes every copy. Either shows
 * wherever the fill is see-through.
 *
 * The browser does not hand out the edge of the bold shape, and working it
 * out as a path would take path offsetting. Drawing it takes neither: the SVG
 * export already has the glyphs' contours (`text/outlineText`), and the same two
 * steps that make the outline there make it here, on a 2D canvas, with the
 * canvas's own path drawing:
 *
 * 1. Stroke the contours wide enough to reach the outer edge of the outline.
 * 2. Take away the inside of the bold shape, made smaller by half the
 *    outline's width.
 *
 * The canvas draws it so in an image of its own (`drawContourOutline` in
 * `contourOutline.ts`, shown in place of the outline's Pixi texts); this module says which text wants it and reads
 * the contours. The contours come from the font's file, which is read and parsed once per
 * font (see "The fonts' contours" below): until that is done the text keeps
 * the browser's stroke.
 *
 * Only a text that needs it comes here (`wantsVectorOutline`): one with an
 * outline, with faked bold, and with a fill that is see-through somewhere.
 * Under an opaque fill the rings do not show, and the outline stays the
 * browser's, as the SVG export leaves its stroke unmasked there.
 */
import { parseHexColor } from '../color/hexColor';
import { drawnFontOf } from '../document/boldWeight';
import type { TextCanvasItem } from '../document/documentTypes';
import { parseRichText } from '../document/richText';
import { drawnText, isInEmojiFallbackRange } from '../fonts/emojiFallback';
import { registeredFonts } from '../fonts/fontRegistry';
import { getRenderBox } from '../geometry/renderBox';
import { canvasTextMeasure } from './canvasTextMeasurer';
import { drawnFontFile } from './drawnFontFile';
import { fontOutlineProvider, peekRunOutline, requestRunOutline } from './fontOutlines';
import type { FontOutlineProvider, OutlineResult, TextOutlineShape } from './types';
import { layoutText } from './layoutText';
import { outlineShapes } from './outlineText';
import { textItemsOf } from './textMeasurement';

/** Whether the emoji fallback may draw any of `text` (see `fonts/emojiFallback`). */
const mayUseFallback = (text: string) => [...drawnText(text)].some(isInEmojiFallbackRange);

/**
 * Whether the browser may fake the bold of any of `item`'s text: of the item,
 * of one of its tagged runs, or of the emoji fallback where the text may use
 * it. Told from the files registered for the families, without reading any or
 * drawing anything, so it is also true for bold in a file that is itself heavy,
 * which Chromium does not fake (see `text/syntheticFontStyle`). That is found
 * out when the outline is laid out: `textOutlineShapes` then has no faked bold
 * and leaves the outline to the browser.
 */
export function hasFakedBold(item: TextCanvasItem): boolean {
  const fonts = registeredFonts();
  return textItemsOf(item).some((run) => {
    // Bold that a heavier weight of the typeface draws is not faked.
    if (drawnFontOf(run, fonts).fontWeight !== 'bold') return false;
    const which = mayUseFallback(run.text) ? (['own', 'fallback'] as const) : (['own'] as const);
    return which.some((font) => drawnFontFile(run, font, fonts)?.synthetic?.bold === true);
  });
}

/**
 * Whether any of `item`'s fills is see-through: the item's own two colours, or
 * the colours of a tagged run. The same test the SVG export masks its stroke
 * by (`strokeElements` in `svgText`), for the item as a whole.
 */
export function hasSeeThroughFill(item: TextCanvasItem): boolean {
  const seeThrough = (color: string) => parseHexColor(color).alpha < 1;
  if (seeThrough(item.fill) || seeThrough(item.secondaryFill)) return true;
  return parseRichText(item.text).runs.some(({ paint }) => {
    if (!paint) return false;
    return paint.kind === 'color' ? seeThrough(paint.color) : seeThrough(paint.start) || seeThrough(paint.end);
  });
}

/**
 * Whether `item`'s outline is drawn from its glyphs' contours rather than by
 * the browser: it has one, some of its bold is faked, and the rings the
 * browser would stroke inside the glyphs would show through its fill.
 */
export function wantsVectorOutline(item: TextCanvasItem): boolean {
  if (!(item.strokeWidth > 0) || !item.stroke || parseHexColor(item.stroke).alpha <= 0) return false;
  return hasSeeThroughFill(item) && hasFakedBold(item);
}

// ---------------------------------------------------------------------------
// The fonts' contours
// ---------------------------------------------------------------------------
//
// Read once per font file, and kept, by `text/fontOutlines`, which the SVG
// export reads them through as well. What an item is drawn with is put
// together from them each time it is asked for, by the item's text as it then
// is and the fonts registered then: changing the text or its tags reads
// nothing that has been read, and a file registered later is read when an item
// comes to be drawn with it.

/**
 * The contours of the fonts `item` is drawn with as its text now is, or null
 * while one of them has not been read. Where the emoji fallback is needed and
 * has no contours, the item's own font outlines those characters, as it did
 * before the fallback was there.
 */
export function peekFontOutlines(item: TextCanvasItem): FontOutlineProvider | null {
  const fonts = registeredFonts();
  const runs: { run: TextCanvasItem; outline: OutlineResult }[] = [];
  for (const run of textItemsOf(item)) {
    const read = peekRunOutline(run, fonts);
    if (!read) return null;
    runs.push({ run, outline: read.outline });
  }
  return fontOutlineProvider(runs);
}

/** Start reading whatever fonts of `item` have not been read, the fallback included where its text needs it. */
export function requestFontOutlines(item: TextCanvasItem): void {
  for (const run of textItemsOf(item)) requestRunOutline(run);
}

// ---------------------------------------------------------------------------
// The outline's shapes
// ---------------------------------------------------------------------------

/**
 * The pieces of `item`'s outline, laid out as the SVG export lays them out,
 * which is as the canvas draws the text. Null where the outline is the
 * browser's to draw: no bold is faked after all, or part of the text has no
 * contours to be had (a system font).
 */
export function textOutlineShapes(item: TextCanvasItem, fontOutlines: FontOutlineProvider): TextOutlineShape[] | null {
  const measure = canvasTextMeasure();
  const shapes = outlineShapes(item, layoutText(item, getRenderBox(item), measure), fontOutlines, measure);
  return shapes?.some((shape) => shape.bold) ? shapes : null;
}
