import type { GeneratorCanvasItem, TextCanvasItem } from '../../document/documentTypes';

/**
 * Injected boundary for SVG export. The core serializer (`documentToSvg`) is pure
 * and synchronous; everything browser-dependent — glyph outlines, text
 * measurement, generator rasterization — is provided through these interfaces so
 * the serializer can be unit-tested in jsdom with deterministic fakes.
 *
 * opentype is a SHAPE provider only: `OutlineFont.glyphPath` returns a glyph
 * contour; it never reports advances. All positioning comes from the
 * `TextMeasurer` (canvas `measureText`, the source Pixi lays text out with).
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
   * a font applies to all text. Null when `text` has none. A font that cannot
   * tell (the test fakes) leaves this out, and is drawn one character at a time.
   */
  substitutions?(text: string): TextSubstitutions | null;
  /**
   * Whether the font has a glyph for the character `ch` (one code point). A
   * font that cannot tell (the test fakes) leaves this out, and is taken to
   * have a glyph for every character.
   */
  hasGlyph?(ch: string): boolean;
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
  /** How far it moves the pen, in em: where a second glyph for the same character starts. */
  advance: number;
}

/**
 * What a font draws for a text, one entry per character (code point): null for a
 * character that keeps its own glyph, otherwise the glyphs drawn at its position
 * instead, one after another. The list is empty for a character that an earlier
 * glyph already covers, such as the i of an fi ligature.
 */
export type TextSubstitutions = readonly (readonly SubstituteGlyph[] | null)[];

export type OutlineUnavailableReason = 'system-font' | 'no-bytes' | 'parse-failed';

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
  | { ok: false; reason: OutlineUnavailableReason };

export interface FontOutlineProvider {
  getOutlineFont(item: TextCanvasItem): OutlineResult;
}

export interface TextMeasurer {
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
   * swashed glyphs do. Pixi aligns a line by the larger of the two widths, so
   * `svgText` needs both to put centred and right-aligned lines where the canvas
   * does.
   *
   * Optional: lines measured without it are aligned by their advance width.
   */
  measureInkWidth?(item: TextCanvasItem, text: string): number;
  /**
   * How much wider the browser draws `sample` (one character) in the item's bold
   * than in the same font at regular weight, in px; 0 when it is no wider. Only
   * meaningful for an item whose bold is faked: both weights then come from one
   * file, and a difference means the browser fakes bold by smearing the glyph
   * that far (Firefox) rather than by growing its outline.
   *
   * Optional: without it faked bold is exported as a grown outline.
   */
  syntheticBoldAdvance?(item: TextCanvasItem, sample: string): number;
  /**
   * Whether the browser draws `sample` (one grapheme) in the item's bold exactly
   * as it draws it in the same font at regular weight. Only meaningful for an
   * item whose family has no bold file: both weights then come from one file,
   * and drawing them the same means the browser does not fake bold with it.
   * Chromium does not where the file is itself heavy (see syntheticFontStyle).
   *
   * False where it cannot be told: nothing to draw with, or a sample that
   * leaves no ink (a zero-width space), which is drawn the same in any weight.
   *
   * Optional: without it the bold of such an item is taken as faked.
   */
  drawsBoldAsRegular?(item: TextCanvasItem, sample: string): boolean;
  /**
   * Distance in px from the top of the item's first line box to its baseline,
   * where the canvas draws it: the font's capitals centred in the line box (see
   * `rendering/textBaseline`). `svgText` adds `lineIndex * lineHeight` for later
   * lines.
   */
  firstBaseline(item: TextCanvasItem): number;
}

export interface NodeRasterizer {
  /** Rasterize a full-canvas generator to a PNG data URL. */
  rasterizeGenerator(item: GeneratorCanvasItem, canvasWidth: number, canvasHeight: number): string;
}

export interface SvgExportDeps {
  fontOutlines: FontOutlineProvider;
  measurer: TextMeasurer;
  rasterizer: NodeRasterizer;
  /**
   * Told every piece of a text item's outline as it is written (see
   * `TextOutlineShape`). The canvas draws the outline of faked bold from these
   * (`rendering/stage/vectorTextOutline`).
   */
  onTextOutline?: (shape: TextOutlineShape) => void;
}

/**
 * The ids of one SVG's definitions (gradients, filters, masks): each `next`
 * is new in that SVG. They are numbered, never made from item ids, which may
 * hold any character and need not be unique in a document.
 */
export interface SvgIds {
  next(prefix: string): string;
}

/** A fresh `SvgIds`, for one SVG: `grad-1`, `fx-2`, `bold-3` and so on. */
export function createSvgIds(): SvgIds {
  let count = 0;
  return {
    next: (prefix) => {
      count += 1;
      return `${prefix}-${count}`;
    },
  };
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

/**
 * A text layer that could not be vectorized. The serializer omits the layer and
 * records this; the controller's blocking policy refuses the download when any
 * are present (decision: block + warn over degrading fidelity).
 */
export interface SvgExportWarning {
  kind: 'unvectorizable-text';
  itemId: string;
  itemName: string;
  fontFamily: string;
  reason: OutlineUnavailableReason;
}

export interface SvgExportResult {
  svg: string;
  warnings: SvgExportWarning[];
}
