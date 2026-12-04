import { isInEmojiFallbackRange } from '../fonts/emojiFallback';
import { asCanvasShapes } from './drawnAsSpace';
import { graphemes } from './graphemes';
import type { GlyphPathStyle, OutlineFont, SubstituteGlyph, TextSubstitutions } from './types';

/**
 * The glyphs a font substitutes in a line, as the canvas draws that line: one
 * entry per character (code point), null where there are none at all.
 *
 * With letter spacing 0, the canvas draws a line with one `fillText`, so the
 * browser shapes it as a whole and neighbouring characters can join
 * (ligatures). With any other letter spacing it draws each character with a
 * `fillText` of its own, so a character only gets what the font does to it
 * standing alone.
 */
export function lineSubstitutions(font: OutlineFont, line: string, letterSpacing: number): TextSubstitutions | null {
  if (letterSpacing === 0) return font.substitutions(line);

  const entries: (readonly SubstituteGlyph[] | null)[] = [];
  let any = false;
  for (const piece of graphemes(line)) {
    const substitutions = font.substitutions(piece);
    if (substitutions) {
      any = true;
      entries.push(...substitutions);
    } else {
      for (let count = [...piece].length; count > 0; count -= 1) entries.push(null);
    }
  }
  return any ? entries : null;
}

/**
 * Characters that are never drawn, so a font needs no glyph for them: the
 * default ignorables (joiners, variation selectors) and the control characters,
 * such as the line breaks of a text, which most fonts have no glyph for.
 */
const NOT_DRAWN = /[\p{Default_Ignorable_Code_Point}\p{Cc}]/u;

/** Characters that never draw anything: every default ignorable (joiners, marks of direction, the soft hyphen, U+034F, variation selectors). */
const DEFAULT_IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;

/** A space or a tab, which draws nothing where the font has no glyph for it. */
const SPACE_OR_TAB = /[\p{Zs}\t]/u;

/**
 * The character the canvas draws for `ch`: a tab, a line tabulation or a form
 * feed as a space (`asCanvasShapes`), every other character as itself.
 */
function drawnCharacter(ch: string): string {
  return asCanvasShapes(ch);
}

/**
 * Whether the canvas draws nothing for the character `ch` in `font`: a default
 * ignorable always (the soft hyphen too: the canvas never shows a hyphen for one,
 * even where a line breaks after it), and a space the font has no glyph for (a
 * tab, a line tabulation or a form feed is drawn as a space: `drawnCharacter`).
 * A space the font has a glyph for is drawn, whatever
 * the glyph is.
 */
export function drawsNothing(font: OutlineFont, ch: string): boolean {
  const drawn = drawnCharacter(ch);
  return DEFAULT_IGNORABLE.test(drawn) || (SPACE_OR_TAB.test(drawn) && !font.hasGlyph(drawn));
}

/**
 * Whether `font` has a glyph for every character of `text` that is drawn at
 * all. A space or a tab it has no glyph for draws nothing (`drawsNothing`), so
 * it needs none, and no fallback font.
 */
export function hasGlyphsFor(font: OutlineFont, text: string): boolean {
  return [...text].every((ch) => NOT_DRAWN.test(ch) || SPACE_OR_TAB.test(ch) || font.hasGlyph(ch));
}

/**
 * `font`, the emoji fallback's, as the canvas uses it: for no character below
 * U+80, whatever glyphs it has (see `EMOJI_FALLBACK_UNICODE_RANGE`).
 */
export function emojiFallbackOutline(font: OutlineFont): OutlineFont {
  return { ...font, hasGlyph: (ch) => isInEmojiFallbackRange(ch) && font.hasGlyph(ch) };
}

/**
 * Whether the browser draws `piece` (one grapheme) from the fallback font rather
 * than from `font`: when `font` lacks a glyph for any of its characters and the
 * fallback has them all. The browser chooses a font for a whole grapheme, so a
 * hand with a skin tone comes from the fallback even with a font that has the
 * hand. Where neither has them all, the system draws it; the export cannot, and
 * keeps it in `font`.
 */
function drawnFromFallback(font: OutlineFont, fallback: OutlineFont, piece: string): boolean {
  return !hasGlyphsFor(font, piece) && hasGlyphsFor(fallback, piece);
}

/** What is drawn at one character of a line: see `glyphsPath`. */
export interface DrawnGlyphs {
  /** Drawn from the fallback font rather than the text's own. */
  fallback: boolean;
  drawn: string | readonly SubstituteGlyph[];
}

/**
 * What the canvas draws at each character (code point) of a line, and from
 * which font: the text's own, or `fallback` for the graphemes it has and the
 * text's own font lacks (the emoji fallback, see `fonts/emojiFallback`).
 *
 * The browser shapes the line with the text's own font, then shapes again with
 * the fallback each run of graphemes that came out with a missing glyph. Both
 * apply their substitutions to what they shape (see `lineSubstitutions`), which
 * is how the fallback joins the characters of an emoji sequence into one glyph.
 */
export function lineGlyphs(
  font: OutlineFont,
  fallback: OutlineFont | undefined,
  line: string,
  letterSpacing: number,
): DrawnGlyphs[] {
  const chars = [...line];
  const own = lineSubstitutions(font, line, letterSpacing);
  const glyphs: DrawnGlyphs[] = chars.map((ch, index) => ({ fallback: false, drawn: own?.[index] ?? ch }));
  if (!fallback) return glyphs;

  const pieces = graphemes(line);
  const fromFallback = pieces.map((piece) => drawnFromFallback(font, fallback, piece));
  let charIndex = 0;
  for (let pieceIndex = 0; pieceIndex < pieces.length; ) {
    if (!fromFallback[pieceIndex]) {
      charIndex += [...pieces[pieceIndex]].length;
      pieceIndex += 1;
      continue;
    }
    // A run of graphemes the fallback draws, shaped together.
    let run = '';
    for (; pieceIndex < pieces.length && fromFallback[pieceIndex]; pieceIndex += 1) run += pieces[pieceIndex];
    const substitutions = lineSubstitutions(fallback, run, letterSpacing);
    [...run].forEach((ch, offset) => {
      glyphs[charIndex + offset] = { fallback: true, drawn: substitutions?.[offset] ?? ch };
    });
    charIndex += [...run].length;
  }
  return glyphs;
}

/**
 * SVG path data for what is drawn at one character of a line: the character's own
 * glyph, or the glyphs substituted for it, each where it is placed relative to
 * the pen position (`SubstituteGlyph`). Null when nothing is drawn there, as
 * for a character that draws nothing (`drawsNothing`). `style` applies to
 * every glyph (see `GlyphPathStyle`).
 */
export function glyphsPath(
  font: OutlineFont,
  drawn: string | readonly SubstituteGlyph[],
  fontSizePx: number,
  penX: number,
  baselineY: number,
  style?: GlyphPathStyle,
): string | null {
  if (typeof drawn === 'string') {
    return drawsNothing(font, drawn) ? null : font.glyphPath(drawnCharacter(drawn), fontSizePx, penX, baselineY, style);
  }
  const paths: string[] = [];
  for (const { glyph, x, y } of drawn) {
    // Faked italic leans the whole line about its baseline, so a glyph raised
    // above it (a mark) leans that much further right.
    const raised = y * fontSizePx;
    const leaned = (style?.slant ?? 0) * raised;
    const path = font.glyphPath(glyph, fontSizePx, penX + x * fontSizePx + leaned, baselineY - raised, style);
    if (path) paths.push(path);
  }
  return paths.length > 0 ? paths.join(' ') : null;
}
