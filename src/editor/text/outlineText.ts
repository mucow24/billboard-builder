/**
 * The glyph outlines of a laid-out text (`layoutText`): which font draws each
 * character, where its glyphs go, and how the browser fakes bold and italic
 * with each font. The SVG export (`io/svg/svgText`) writes them; the outline of
 * faked bold on the canvas (`text/vectorTextOutline`) is drawn from
 * them (`outlineShapes`).
 *
 * The font file supplies only the glyphs' shapes; every position comes from the
 * layout and from `TextMeasure`, as the canvas places its glyphs.
 */
import type { TextCanvasItem } from '../document/documentTypes';
import type { RichTextRun } from '../document/richText';
import { graphemeIndexOfCodePoints } from './graphemes';
import { fragmentInkArea } from './layoutText';
import type { TextLayout } from './layoutText';
import { glyphsPath, lineGlyphs } from './svgTextGlyphs';
import type { DrawnGlyphs } from './svgTextGlyphs';
import { SYNTHETIC_OBLIQUE_SLANT, syntheticBoldFor, type SyntheticBold } from './syntheticFontStyle';
import type { TextDecorationBox } from './textDecoration';
import { richTextRunItem } from './textMeasurement';
import { textStrokeOf } from './textStroke';
import type {
  FontOutlineProvider,
  GlyphPathStyle,
  OutlineFont,
  OutlineResult,
  OutlineUnavailableReason,
  SyntheticFontStyle,
  TextMeasure,
  TextOutlineShape,
} from './types';

/** The glyphs of a text item that one font draws, and how the browser fakes bold and italic with it. */
export interface GlyphGroup {
  font: OutlineFont;
  /** Faked bold, when the browser fakes it with this font. */
  bold: SyntheticBold | null;
  /** A smeared glyph is drawn once at each of these distances right of its pen position. */
  penOffsets: readonly number[];
  glyphStyle: GlyphPathStyle;
  /** The SVG path data of the glyphs, as they are drawn. */
  paths: string[];
  /** Of those, the glyphs at their pen positions: all of them unless they are smeared. */
  unsmearedPaths: string[];
}

/** The glyph groups of a text: its own font's, and the emoji fallback's where it has one. */
export interface GlyphGroups {
  own: GlyphGroup;
  fallback: GlyphGroup | null;
}

/**
 * The glyphs of a piece of a text: of all of the lines of plain text, which
 * share their fonts' faked bold, or of one fragment of tagged text, drawn as a
 * text of its own. Only a piece with glyphs to draw is outlined.
 */
export interface OutlinedPiece {
  /** The fragment, by its line's and its own index; null for all of plain text. */
  fragment: { line: number; index: number } | null;
  groups: GlyphGroups;
}

/**
 * The outlined pieces of a text, in the order of its fragments, or why a font
 * of it has no outlines, and the family of that font: the text's own, or the
 * one a run is drawn in.
 */
export type TextOutline =
  | {
      ok: true;
      pieces: OutlinedPiece[];
      /** What of it the export cannot draw as the canvas does: see `unexportable`. */
      unexportable: Unexportable | null;
    }
  | { ok: false; reason: OutlineUnavailableReason; fontFamily: string };

/** Why the export refuses a text it has outlines for, and the family concerned. */
export interface Unexportable {
  reason: 'right-to-left' | 'cursive-attachment' | 'missing-glyphs';
  fontFamily: string;
}

type OutlineFonts = Extract<OutlineResult, { ok: true }>;

/**
 * The glyph outlines of `item`, laid out as `layout`, with the fonts of
 * `fonts`. `measure` places each glyph (see `kernedOffsets`) and tells how the
 * browser fakes bold (see `syntheticBoldFor`).
 *
 * Characters the item's font has no glyph for, and the emoji fallback has, are
 * outlined from the fallback (`lineGlyphs`), as the canvas draws them. Their
 * bold and italic are faked by what the fallback lacks, in a group of their own.
 */
export function outlineText(
  item: TextCanvasItem,
  layout: TextLayout,
  fonts: FontOutlineProvider,
  measure: TextMeasure,
): TextOutline {
  if (layout.rule === 'plain') {
    const lookup = fonts.getOutlineFont(item);
    if (!lookup.ok) return { ok: false, reason: lookup.reason, fontFamily: lookup.fontFamily ?? item.fontFamily };
    const fragments = layout.lines.flatMap((line) => line.fragments.map((fragment) => ({ line, fragment })));
    // What is drawn at each character of each line, and from which font. Each
    // font has its own glyph group, as the browser fakes bold and italic for
    // each apart.
    const shaped = fragments.map(({ fragment }) => shapedText(item, lookup, fragment));
    const groups = glyphGroups(item, lookup, shaped, measure);
    const width = (text: string) => measure.measureWidth(item, text);
    fragments.forEach(({ line }, index) => placeGlyphs(item, shaped[index], line.left, line.baseline, groups, width));
    return {
      ok: true,
      pieces: hasGlyphPaths(groups) ? [{ fragment: null, groups }] : [],
      unexportable: unexportable(item, shaped.map((text) => ({ text, font: lookup.font, family: item.fontFamily }))),
    };
  }

  const runFonts = new Map<RichTextRun, { item: TextCanvasItem; lookup: OutlineFonts }>();
  for (const run of layout.runs) {
    const runItem = richTextRunItem(item, run);
    const lookup = fonts.getOutlineFont(runItem);
    if (!lookup.ok) return { ok: false, reason: lookup.reason, fontFamily: lookup.fontFamily ?? runItem.fontFamily };
    runFonts.set(run, { item: runItem, lookup });
  }

  const pieces: OutlinedPiece[] = [];
  const drawn: DrawnFragment[] = [];
  layout.lines.forEach((line, lineIndex) => {
    line.fragments.forEach((fragment, index) => {
      const font = runFonts.get(fragment.run);
      if (!font) return;
      // The canvas draws each fragment as a text of its own.
      const shaped = shapedText(item, font.lookup, fragment);
      drawn.push({ text: shaped, font: font.lookup.font, family: font.item.fontFamily });
      const groups = glyphGroups(font.item, font.lookup, [shaped], measure);
      const width = (text: string) => measure.measureWidth(font.item, text);
      placeGlyphs(item, shaped, line.left + fragment.x, line.baseline, groups, width);
      if (hasGlyphPaths(groups)) pieces.push({ fragment: { line: lineIndex, index }, groups });
    });
  });
  return { ok: true, pieces, unexportable: unexportable(item, drawn) };
}

/**
 * Characters of a script written right to left, and the marks that make text
 * run right to left. The export lays every line out left to right in typing
 * order, so such text would come out mirrored.
 *
 * The scripts are, by name, the seven right-to-left scripts of the basic
 * plane and Adlam, so the characters of no script among their letters (the
 * Arabic comma, the tatweel) stay with the text around them; and the two
 * ranges Unicode sets aside for right-to-left scripts in the supplementary
 * planes, U+10800 to U+10FFF and U+1E800 to U+1EFFF, so every historic script
 * and every one to come (B59). Ranges there, not names: a name newer than a
 * browser's own Unicode data would make the expression a syntax error.
 */
const RIGHT_TO_LEFT =
  /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}\u{10800}-\u{10fff}\u{1e800}-\u{1efff}\u200f\u061c\u202b\u202e\u2067]/u;

/**
 * Characters that are drawn with nothing where a font lacks them: the default
 * ignorables and control characters (see `hasGlyphsFor`), and spaces.
 */
const NEEDS_NO_GLYPH = /[\p{Default_Ignorable_Code_Point}\p{Cc}\p{White_Space}]/u;

/** A fragment as `outlineText` draws it, with the font and family of its own glyphs. */
interface DrawnFragment {
  text: ShapedText;
  font: OutlineFont;
  family: string;
}

/**
 * What of a text the export cannot draw as the canvas does, and the family it
 * is in (decision 13 of the plan: refuse rather than export it wrongly):
 * right-to-left text; text that a font chaining its glyphs would draw with
 * other glyphs, or move (`OutlineFont.chainsText`); or a character that
 * neither the text's font nor the emoji fallback has a glyph for, which the
 * canvas draws from a font of the
 * system and the export would draw as the missing-glyph box. That is judged on
 * what the shaper draws, not on the typed character's cmap entry: a character
 * is missing only where it is left to its own glyph and the font has none
 * (HarfBuzz's .notdef). A letter the font builds from a base and a mark, or a
 * mark it composes with its base, is drawn as the canvas draws it. Characters
 * that need no glyph and emoji the fallback draws are fine too. Null when
 * there is nothing of the kind.
 */
function unexportable(item: TextCanvasItem, fragments: readonly DrawnFragment[]): Unexportable | null {
  if (fragments.some(({ text }) => RIGHT_TO_LEFT.test(text.text))) {
    return { reason: 'right-to-left', fontFamily: item.fontFamily };
  }
  for (const { text, font, family } of fragments) {
    if (font.chainsText(text.text)) return { reason: 'cursive-attachment', fontFamily: family };
    const missing = [...text.text].some((ch, index) => {
      const { drawn, fallback } = text.glyphs[index];
      return typeof drawn === 'string' && !fallback && !NEEDS_NO_GLYPH.test(ch) && !font.hasGlyph(ch);
    });
    if (missing) return { reason: 'missing-glyphs', fontFamily: family };
  }
  return null;
}

/**
 * A box that holds all of the ink of `piece` of `layout`, its outline
 * included: the text's ink bounds, or its fragment's ink area.
 */
export function outlinedPieceArea(layout: TextLayout, piece: OutlinedPiece): TextDecorationBox {
  if (!piece.fragment) return layout.inkBounds ?? { x: 0, y: 0, width: layout.box.width, height: layout.box.height };
  const line = layout.lines[piece.fragment.line];
  return fragmentInkArea(layout, line, line.fragments[piece.fragment.index]);
}

/** The groups of `groups` that draw anything, the text's own font first. */
export function drawingGroups(groups: GlyphGroups): GlyphGroup[] {
  return [groups.own, ...(groups.fallback ? [groups.fallback] : [])].filter((group) => group.paths.length > 0);
}

/**
 * The pieces of the outline of `item`, laid out and outlined as the SVG export
 * does it: one for every glyph group that draws anything, of every piece, with
 * the area of its piece. None where the item has no outline; null where a
 * font of it has no outlines (a system font), or where the SVG export would
 * refuse the text (`unexportable`: right-to-left text, a font chaining its
 * glyphs, a character no font has), which the browser's own outline then
 * draws as it draws the fill.
 */
export function outlineShapes(
  item: TextCanvasItem,
  layout: TextLayout,
  fonts: FontOutlineProvider,
  measure: TextMeasure,
): TextOutlineShape[] | null {
  if (!layout.stroke) return [];
  const outline = outlineText(item, layout, fonts, measure);
  if (!outline.ok || outline.unexportable) return null;
  return outline.pieces.flatMap((piece) => {
    const area = outlinedPieceArea(layout, piece);
    return drawingGroups(piece.groups).map((group) => ({
      d: group.paths.join(' '),
      unsmearedD: group.unsmearedPaths.join(' '),
      bold: group.bold,
      area,
    }));
  });
}

/** A line of text, or a fragment of one, with what the canvas draws at each of its characters (`lineGlyphs`). */
interface ShapedText {
  /** Without the spaces the canvas takes off its end. */
  text: string;
  /** Measured width of `text`: kerning included, letter spacing left out. */
  advance: number;
  glyphs: DrawnGlyphs[];
}

function shapedText(
  item: Pick<TextCanvasItem, 'letterSpacing'>,
  lookup: OutlineFonts,
  fragment: { text: string; advance: number },
): ShapedText {
  return {
    text: fragment.text,
    advance: fragment.advance,
    glyphs: lineGlyphs(lookup.font, lookup.fallback?.font, fragment.text, item.letterSpacing),
  };
}

/**
 * The glyph group of `font`, which draws the characters `text` of `item`, with
 * `synthetic` as what the browser fakes when it draws them.
 */
function glyphGroup(
  item: TextCanvasItem,
  font: OutlineFont,
  synthetic: SyntheticFontStyle | undefined,
  text: string,
  measure: TextMeasure,
): GlyphGroup {
  const bold = synthetic?.bold ? syntheticBoldFor(item, text, measure) : null;
  return {
    font,
    bold,
    penOffsets: bold?.kind === 'smear' ? bold.offsets : [0],
    // Stroked outlines need their contours closed, or the stroke has gaps.
    glyphStyle: {
      slant: synthetic?.italic ? SYNTHETIC_OBLIQUE_SLANT : 0,
      closed: bold?.kind === 'stroke' || textStrokeOf(item) !== null,
    },
    paths: [],
    unsmearedPaths: [],
  };
}

/**
 * The glyph groups that draw `texts` with the fonts of `lookup`, each told how
 * the browser fakes bold and italic for `fontItem` from the characters it draws.
 */
function glyphGroups(
  fontItem: TextCanvasItem,
  lookup: OutlineFonts,
  texts: readonly ShapedText[],
  measure: TextMeasure,
): GlyphGroups {
  const textFrom = (fallback: boolean) =>
    texts
      .flatMap(({ text, glyphs }) => [...text].filter((_, index) => glyphs[index].fallback === fallback))
      .join('');
  return {
    own: glyphGroup(fontItem, lookup.font, lookup.synthetic, textFrom(false), measure),
    fallback: lookup.fallback
      ? glyphGroup(fontItem, lookup.fallback.font, lookup.fallback.synthetic, textFrom(true), measure)
      : null,
  };
}

/**
 * Add the glyphs of `shaped` to their groups, the text starting at `left` on
 * the baseline `baselineY`. Each character goes where the canvas draws it (see
 * `kernedOffsets`); `width` is the width of a text in the text's font.
 */
function placeGlyphs(
  item: Pick<TextCanvasItem, 'fontSize' | 'letterSpacing'>,
  shaped: ShapedText,
  left: number,
  baselineY: number,
  groups: GlyphGroups,
  width: (text: string) => number,
): void {
  // Letter spacing is added once per grapheme, so every code point of one
  // gets as much of it as the grapheme's first.
  const spacingsBefore = graphemeIndexOfCodePoints(shaped.text);
  // Ligatures and other glyphs the fonts put in place of characters; see svgTextGlyphs.
  kernedOffsets(shaped.text, shaped.advance, width).forEach(({ offset }, index) => {
    const { fallback: fromFallback, drawn } = shaped.glyphs[index];
    const group = fromFallback && groups.fallback ? groups.fallback : groups.own;
    const penX = left + offset + spacingsBefore[index] * item.letterSpacing;
    group.penOffsets.forEach((penOffset, copy) => {
      const path = glyphsPath(group.font, drawn, item.fontSize, penX + penOffset, baselineY, group.glyphStyle);
      if (!path) return;
      group.paths.push(path);
      if (copy === 0) group.unsmearedPaths.push(path);
    });
  });
}

function hasGlyphPaths(groups: GlyphGroups): boolean {
  return groups.own.paths.length > 0 || (groups.fallback?.paths.length ?? 0) > 0;
}

/**
 * Where each character of a line starts, measured from the line's left edge and
 * leaving letter spacing aside: the width of the line minus the width of the text
 * from that character on.
 *
 * This is where the canvas puts it. The canvas draws a line with letterSpacing 0
 * in one `fillText` call, so the browser kerns
 * neighbouring glyphs; with any other letterSpacing it draws character by
 * character and moves the pen by how much narrower the remaining text measures
 * once the character is taken off. Both come to the rule above. Adding up
 * single-character widths leaves the kerning out, and the width of the text
 * before a character leaves out the kerning between it and its predecessor.
 *
 * The rule gives positions only. Which glyph is drawn at a character is
 * `lineSubstitutions`' part: where the browser joins letters into a ligature
 * (letterSpacing 0), that one glyph is drawn at the first of them and nothing at
 * the others.
 */
function kernedOffsets(
  lineText: string,
  textWidth: number,
  measure: (text: string) => number,
): { ch: string; offset: number }[] {
  const offsets: { ch: string; offset: number }[] = [];
  let rest = lineText;
  let restWidth = textWidth;
  for (const ch of lineText) {
    offsets.push({ ch, offset: textWidth - restWidth });
    rest = rest.slice(ch.length);
    restWidth = rest.length > 0 ? measure(rest) : 0;
  }
  return offsets;
}
