import type { TextCanvasItem } from '../document/documentTypes';

/**
 * Injected boundary for SVG export. The core serializer (`documentToSvg`) is pure
 * and synchronous; everything browser-dependent — glyph outlines, text
 * measurement, generator rasterization — is provided through these interfaces so
 * the serializer can be unit-tested in jsdom with deterministic fakes.
 *
 * opentype is a SHAPE provider only: `OutlineFont.glyphPath` returns a glyph
 * contour; it never reports advances. All positioning comes from the
 * `TextMeasure` (canvas `measureText`, the source the canvas lays text out with).
 * Measuring does not by itself get kerning right: the widths of single
 * characters leave it out. `svgText` therefore places each glyph from the
 * measured width of the rest of its line, which is the rule the canvas follows.
 */
export interface OutlineFont {
  readonly unitsPerEm: number;
  /**
   * SVG path `d` for `ch` placed with its baseline origin at (penX, baselineY), or null
   * if there is nothing to draw: the glyph has no outline, or its position or size is
   * not a finite number.
   *
   * `style` changes how the outline is written (see `GlyphPathStyle`). A font that
   * cannot do that (the test fakes) ignores it.
   */
  glyphPath(ch: string, fontSizePx: number, penX: number, baselineY: number, style?: GlyphPathStyle): string | null;
  /** The same for a glyph the font puts in place of characters, given by its index in the font (see `substitutions`). */
  glyphPath(glyphIndex: number, fontSizePx: number, penX: number, baselineY: number, style?: GlyphPathStyle): string | null;
  /**
   * The glyphs the canvas draws in place of the characters' own when it draws
   * `text` in one piece: ligatures (f + i as one glyph) and the other substitutions
   * a font applies to all text. Null when `text` has none.
   */
  substitutions(text: string): TextSubstitutions | null;
  /** Whether the font has a glyph for the character `ch` (one code point). */
  hasGlyph(ch: string): boolean;
}

/** How `OutlineFont.glyphPath` writes a glyph, for the styles the export fakes (see syntheticFontStyle). */
export interface GlyphPathStyle {
  /**
   * Leans the glyph to the right about its baseline, by this distance for each
   * unit of height: how faked italic is drawn.
   */
  slant?: number;
  /**
   * Ends every contour with a closepath (`Z`). Filling does not need it: an open
   * contour is filled as if it were closed. Stroking does: an open contour gets no
   * stroke along the edge that would close it and no join at the corner where it
   * starts. Asked for where the glyphs are stroked (faked bold).
   */
  closed?: boolean;
}

/** A glyph a font draws in place of one or more characters. */
export interface SubstituteGlyph {
  /** Its index in the font, for `OutlineFont.glyphPath`. */
  glyph: number;
  /** Where its origin is, in em, right of the pen position of the character it is drawn at. */
  x: number;
  /** And how far above the baseline, in em: a mark attached to its base. */
  y: number;
}

/**
 * What a font draws for a text, one entry per character (code point): null for a
 * character that keeps its own glyph, otherwise the glyphs drawn at its position
 * instead, one after another. The list is empty for a character that an earlier
 * glyph already covers, such as the i of an fi ligature.
 */
export type TextSubstitutions = readonly (readonly SubstituteGlyph[] | null)[];

/**
 * Why a text has no outlines to export: its family is drawn by a system font;
 * its file could not be loaded or read; a font the document stores did not
 * register in this session (`font-missing`); or the text has characters only
 * the emoji fallback draws, and the fallback has no outlines
 * (`fallback-unavailable`); or the text shaper the export takes its glyphs
 * from (`shaper`) could not be loaded (`shaper-unavailable`), or its JavaScript
 * did not import, which only a reload tries again (`shaper-needs-reload`); or the text runs
 * right to left, which the export would lay out mirrored (`right-to-left`), or
 * has a character no font of it has a glyph for, which the export would draw
 * as the missing-glyph box (`missing-glyphs`).
 */
export type OutlineUnavailableReason =
  | 'system-font'
  | 'no-bytes'
  | 'parse-failed'
  | 'font-missing'
  | 'fallback-unavailable'
  | 'shaper-unavailable'
  | 'shaper-needs-reload'
  | 'right-to-left'
  | 'missing-glyphs';

/**
 * What the browser fakes when it draws a text with the font file resolved for it:
 * bold when the text is bold and the file is not registered as bold, italic
 * likewise. The export fakes the same (see syntheticFontStyle). For bold this is
 * what the browser may fake: Chromium leaves a file that is itself heavy as it
 * is, which `syntheticBoldFor` finds out from the browser.
 */
export interface SyntheticFontStyle {
  bold: boolean;
  italic: boolean;
}

/**
 * The font the canvas draws a text's emoji from where the text's own font has
 * none (see `fonts/emojiFallback`), and what the browser fakes when it draws
 * them with it. That is decided apart from the text's own font: the fallback
 * may need bold faked where the text's own font has a bold file.
 */
export interface FallbackOutline {
  font: OutlineFont;
  synthetic?: SyntheticFontStyle;
}

/**
 * Either the resolved outline font, or why it could not be obtained (drives the
 * block+warn path). `fallback` is there when the item has characters its own
 * font lacks and the emoji fallback could be obtained.
 */
export type OutlineResult =
  | { ok: true; font: OutlineFont; synthetic?: SyntheticFontStyle; fallback?: FallbackOutline }
  | {
      ok: false;
      reason: OutlineUnavailableReason;
      /** The family of the font that has none, where it is not the text's own (a heavier weight, the fallback). */
      fontFamily?: string;
    };

export interface FontOutlineProvider {
  getOutlineFont(item: TextCanvasItem): OutlineResult;
}

/**
 * How text is measured, as the canvas draws it. One implementation:
 * `canvasTextMeasure` (`text/canvasTextMeasurer`), the canvas's own
 * `measureText`. Unit tests use the fake in `src/test/svgExportFakes.ts`.
 */
export interface TextMeasure {
  /**
   * Width in px of `text` at the item's resolved font, EXCLUDING letterSpacing
   * and INCLUDING the kerning between its characters, as canvas `measureText`
   * reports it. Glyph placement depends on the kerning being in here.
   */
  measureWidth(item: TextCanvasItem, text: string): number;
  /**
   * Width in px of the ink of `text`, from its leftmost to its rightmost painted
   * point (canvas `actualBoundingBoxLeft + actualBoundingBoxRight`), EXCLUDING
   * letterSpacing. Usually a little narrower than `measureWidth`; wider where a
   * glyph at either end of the text reaches past its advance, as slanted and
   * swashed glyphs do. A line is aligned by the larger of the two widths, so
   * `svgText` needs both to put centred and right-aligned lines where the canvas
   * does.
   */
  measureInkWidth(item: TextCanvasItem, text: string): number;
  /**
   * How far the ink of `text` reaches from its pen position, in px, as canvas
   * `measureText` reports it (`actualBoundingBoxLeft`, `Right`, `Ascent` and
   * `Descent`; a bound the browser does not report counts as 0). Left and
   * descent count positive away from the pen, so a glyph that starts right of
   * its pen has a negative `left`. Letter spacing is left out. The text
   * rasteriser (`textRasterInput`) sizes its canvas from it, and takes from
   * it the ascent and descent a run's texture places a first line by
   * (`FONT_METRICS_TEXT`).
   */
  measureInk(item: TextCanvasItem, text: string): TextInk;
  /**
   * How far in px the ink of `text` reaches left of the pen (canvas
   * `actualBoundingBoxLeft`), negative where it starts right of the pen. With
   * `measureInkWidth` it places the ink of a fragment of tagged text on its
   * line, which a tagged line is aligned by as a line without tags is.
   */
  measureInkLeft(item: TextCanvasItem, text: string): number;
  /**
   * How much wider the browser draws `sample` (one character) in the item's bold
   * than in the same font at regular weight, in px; 0 when it is no wider. Only
   * meaningful for an item whose bold is faked: both weights then come from one
   * file, and a difference means the browser fakes bold by smearing the glyph
   * that far (Firefox) rather than by growing its outline.
   */
  syntheticBoldAdvance(item: TextCanvasItem, sample: string): number;
  /**
   * Whether the browser draws `sample` (one grapheme) in the item's bold exactly
   * as it draws it in the same font at regular weight. Only meaningful for an
   * item whose family has no bold file: both weights then come from one file,
   * and drawing them the same means the browser does not fake bold with it.
   * Chromium does not where the file is itself heavy (see syntheticFontStyle).
   *
   * False where it cannot be told: nothing to draw with, or a sample that
   * leaves no ink (a zero-width space), which is drawn the same in any weight.
   */
  drawsBoldAsRegular(item: TextCanvasItem, sample: string): boolean;
  /**
   * Distance in px from the top of the item's first line box to its baseline,
   * where the canvas draws it: the font's capitals centred in the line box (see
   * `text/textBaseline`). `svgText` adds `lineIndex * lineHeight` for later
   * lines.
   */
  firstBaseline(item: TextCanvasItem): number;
}

/** The reach of a text's ink from its pen position (see `TextMeasure.measureInk`). */
export interface TextInk {
  left: number;
  right: number;
  ascent: number;
  descent: number;
}

/**
 * One piece of the outline of a text item: the glyphs one font draws, in a
 * plain item or in one fragment of a tagged one, in the item's own coordinates.
 */
export interface TextOutlineShape {
  /** The SVG path data of the glyphs as they are drawn, smeared copies included. */
  d: string;
  /** The same without the copies of a smear: the glyphs at their pen positions. */
  unsmearedD: string;
  /** How the browser fakes the glyphs' bold, where it does (see `syntheticFontStyle`). */
  bold: { kind: 'stroke'; width: number } | { kind: 'smear'; offsets: readonly number[] } | null;
  /** A box that holds all of the ink of the piece and its outline. */
  area: { x: number; y: number; width: number; height: number };
}
