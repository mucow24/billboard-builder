/**
 * Which glyphs the canvas draws for a piece of text, from HarfBuzz, the
 * shaping engine of Chromium and Firefox (loaded by `shaper`). This is the
 * `OutlineFont.substitutions` of a font read for its outlines: where a font
 * puts other glyphs in place of the characters' own (ligatures, contextual
 * alternates, composed and decomposed accents, the conjuncts of Devanagari),
 * and where in the character's place each of them goes.
 *
 * - Positions between characters are not taken from HarfBuzz: every character,
 *   or the first character of a cluster, is placed where the canvas measures
 *   it (`kernedOffsets`, outlineText). harfbuzzjs is a reduced build that
 *   ignores legacy `kern` tables, which the browser applies.
 * - Inside a cluster the glyphs are placed by HarfBuzz, relative to the first:
 *   a mark at its anchor on the base, the glyphs of a multiple substitution
 *   one after the other.
 * - A cluster whose glyphs are just its characters' own, none of them moved,
 *   is left to the characters: each is drawn at its own measured position.
 * - A character that leaves no ink (a default ignorable, which HarfBuzz is
 *   told to remove, or a space the font lacks, which HarfBuzz draws with the
 *   font's space) draws nothing.
 * - Characters the font lacks (glyph 0) keep their own glyphs: the canvas
 *   draws them from another font.
 *
 * Text is shaped in runs of one script and direction, as the browser cuts it:
 * digits, spaces, punctuation and combining marks join the letter before
 * them, or the first letter for those leading the text.
 */
import type { Face as HarfBuzzFace, Feature as HarfBuzzFeature, Font as HarfBuzzFont } from 'harfbuzzjs';

import { asCanvasShapes } from './drawnAsSpace';
import type { HarfBuzz } from './shaper';
import type { SubstituteGlyph, TextSubstitutions } from './types';

/**
 * The features HarfBuzz applies, pinned: those Chromium was measured to apply
 * to canvas text with nothing asking for more (Chromium 145, see the probe in
 * glyphSubstitution.ts's history): rvrn, ccmp, locl, rlig, calt, clig, liga
 * and rclt (and HarfBuzz's own ltra, ltrm and frac, numr and dnom around a
 * fraction slash). Not `rand`, which HarfBuzz turns on by default: random
 * alternates would draw a different glyph than the canvas does.
 */
export const SHAPING_FEATURES: readonly (readonly [string, number])[] = [
  ['rvrn', 1],
  ['ccmp', 1],
  ['locl', 1],
  ['rlig', 1],
  ['calt', 1],
  ['clig', 1],
  ['liga', 1],
  ['rclt', 1],
  ['rand', 0],
];

const SCRIPT_NAMES = [
  'Latin',
  'Greek',
  'Cyrillic',
  'Armenian',
  'Georgian',
  'Hebrew',
  'Arabic',
  'Syriac',
  'Thaana',
  'Devanagari',
  'Bengali',
  'Gurmukhi',
  'Gujarati',
  'Oriya',
  'Tamil',
  'Telugu',
  'Kannada',
  'Malayalam',
  'Sinhala',
  'Thai',
  'Lao',
  'Tibetan',
  'Myanmar',
  'Khmer',
  'Ethiopic',
  'Cherokee',
  'Mongolian',
  'Hangul',
  'Hiragana',
  'Katakana',
  'Bopomofo',
  'Han',
];
const SCRIPTS = SCRIPT_NAMES.map((name) => new RegExp(`\\p{Script=${name}}`, 'u'));
const NEUTRAL = /[\p{Script=Common}\p{Script=Inherited}]/u;
const UNKNOWN_SCRIPT = -1;
const DEFAULT_IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;
const WHITE_SPACE = /\p{White_Space}/u;

/**
 * Opening brackets by the closing bracket that pairs with them: ASCII's, the
 * guillemets, the CJK corner brackets and the full-width parentheses.
 */
const OPENING_BRACKETS = new Map(
  [
    [0x28, 0x29],
    [0x5b, 0x5d],
    [0x7b, 0x7d],
    [0xab, 0xbb],
    [0x2039, 0x203a],
    [0x300c, 0x300d],
    [0x300e, 0x300f],
    [0xff08, 0xff09],
  ].map(([opening, closing]) => [String.fromCodePoint(closing), String.fromCodePoint(opening)]),
);

/**
 * The script of each character, as an index into `SCRIPTS` (`UNKNOWN_SCRIPT`
 * for a letter of none of them): neutral characters take the script of the
 * letter before them, or of the first letter for those leading the text. A
 * closing bracket takes the script of the bracket it closes, as in Chromium:
 * in "abc (" + Cyrillic + ") xyz" both brackets go with the Latin text.
 */
export function scriptsOf(chars: readonly string[]): number[] {
  const own = chars.map((ch) => {
    if (NEUTRAL.test(ch)) return undefined;
    const index = SCRIPTS.findIndex((pattern) => pattern.test(ch));
    return index < 0 ? UNKNOWN_SCRIPT : index;
  });
  let current = own.find((script) => script !== undefined) ?? 0;
  const open: { bracket: string; script: number }[] = [];
  return own.map((script, index) => {
    current = script ?? current;
    const ch = chars[index];
    const opening = OPENING_BRACKETS.get(ch);
    if (opening) {
      let at = open.length - 1;
      while (at >= 0 && open[at].bracket !== opening) at -= 1;
      if (at >= 0) {
        const paired = open[at].script;
        open.length = at;
        return paired;
      }
    } else if ([...OPENING_BRACKETS.values()].includes(ch)) {
      open.push({ bracket: ch, script: current });
    }
    return current;
  });
}

/** A font file as HarfBuzz shapes it. */
export interface ShapingFont {
  readonly hb: HarfBuzz;
  readonly face: HarfBuzzFace;
  readonly font: HarfBuzzFont;
  readonly unitsPerEm: number;
  /** The font chains glyphs with cursive attachment: see `chainsGlyphs`. */
  readonly chainsGlyphs: boolean;
}

const CURSIVE_ATTACHMENT = 3;
const EXTENSION = 9;

/**
 * Whether a GPOS table has a lookup of cursive attachment (type 3), also
 * wrapped in an Extension lookup (type 9, whose subtables name the type they
 * wrap): each glyph is moved, up and down too, to where the one before it
 * ends. Read from the table's bytes; a table that ends early is read as far
 * as it goes.
 */
export function chainsGlyphs(gpos: Uint8Array | undefined): boolean {
  if (!gpos || gpos.byteLength < 10) return false;
  const view = new DataView(gpos.buffer, gpos.byteOffset, gpos.byteLength);
  const u16 = (at: number) => (at + 2 <= view.byteLength ? view.getUint16(at) : 0);
  const lookupList = u16(8);
  for (let index = 0; index < u16(lookupList); index += 1) {
    const lookup = lookupList + u16(lookupList + 2 + index * 2);
    const type = u16(lookup);
    if (type === CURSIVE_ATTACHMENT) return true;
    if (type !== EXTENSION) continue;
    for (let subtable = 0; subtable < u16(lookup + 4); subtable += 1) {
      if (u16(lookup + u16(lookup + 6 + subtable * 2) + 2) === CURSIVE_ATTACHMENT) return true;
    }
  }
  return false;
}

/**
 * The HarfBuzz font of `sfnt`, a TrueType or OpenType file (not WOFF: see
 * `woff`). The face is at its default instance, as the outlines are.
 */
export function createShapingFont(hb: HarfBuzz, sfnt: ArrayBuffer): ShapingFont {
  const face = new hb.Face(new hb.Blob(sfnt), 0);
  return {
    hb,
    face,
    font: new hb.Font(face),
    unitsPerEm: face.upem,
    chainsGlyphs: chainsGlyphs(face.referenceTable('GPOS')),
  };
}

/**
 * Whether the canvas draws `text` with `shaping` with glyphs other than the
 * characters' own, or moved: `shapeText` gives a substitution that is more than
 * an invisible character dropped. A soft hyphen or a zero-width joiner between
 * glyphs that stay as they are draws nothing, on the canvas as in the export
 * (B64).
 */
export function shapeChangesGlyphs(shaping: ShapingFont, text: string): boolean {
  const substitutions = shapeText(shaping, text);
  if (substitutions === null) return false;
  const chars = Array.from(asCanvasShapes(text));
  return substitutions.some((glyphs, at) => glyphs !== null && !(glyphs.length === 0 && DEFAULT_IGNORABLE.test(chars[at])));
}

interface ShapedGlyph {
  glyph: number;
  cluster: number;
  xAdvance: number;
  xOffset: number;
  yOffset: number;
}

function shapeRun(
  shaping: ShapingFont,
  features: HarfBuzzFeature[],
  codePoints: number[],
  start: number,
  end: number,
  language: string | undefined,
): ShapedGlyph[] {
  const { hb } = shaping;
  const buffer = new hb.Buffer();
  buffer.addCodePoints(codePoints, start, end - start);
  if (language) buffer.setLanguage(language);
  buffer.guessSegmentProperties();
  buffer.setFlags(hb.BufferFlag.REMOVE_DEFAULT_IGNORABLES);
  hb.shape(shaping.font, buffer, features);
  const positions = buffer.getGlyphPositions();
  return buffer.getGlyphInfos().map((info, index) => ({
    glyph: info.codepoint,
    cluster: info.cluster,
    xAdvance: positions[index].xAdvance,
    xOffset: positions[index].xOffset,
    yOffset: positions[index].yOffset,
  }));
}

/**
 * The glyphs drawn for `text` (a piece the canvas draws in one go) with
 * `shaping`: see `TextSubstitutions`. Null when every character keeps its own
 * glyph at its own position.
 *
 * Without `language`, no language's rules apply, which is what the canvas
 * draws: Pixi draws text on a canvas that is not in the page, and such a
 * canvas was measured to take no language, neither the browser's
 * (`navigator.language`) nor the page's `lang`, in Chromium, Firefox and
 * WebKit (e2e/shaper/probes.shaper.ts, Poiret One's Serbian forms).
 */
export function shapeText(shaping: ShapingFont, text: string, language?: string): TextSubstitutions | null {
  const chars = Array.from(asCanvasShapes(text));
  if (chars.length === 0) return null;
  const codePoints = chars.map((ch) => ch.codePointAt(0) ?? 0);
  const own = codePoints.map((code) => shaping.font.nominalGlyph(code) ?? 0);
  const scripts = scriptsOf(chars);
  const features = SHAPING_FEATURES.map(([tag, value]) => new shaping.hb.Feature(tag, value));
  const scale = 1 / shaping.unitsPerEm;

  const result: (readonly SubstituteGlyph[] | null)[] = chars.map((ch) => (DEFAULT_IGNORABLE.test(ch) ? [] : null));
  let substituted = result.some((entry) => entry !== null);

  for (let start = 0; start < chars.length; ) {
    let end = start + 1;
    while (end < chars.length && scripts[end] === scripts[start]) end += 1;

    // Glyphs by cluster, in text order; in each cluster, from left to right.
    const byCluster = new Map<number, ShapedGlyph[]>();
    for (const glyph of shapeRun(shaping, features, codePoints, start, end, language)) {
      const glyphs = byCluster.get(glyph.cluster) ?? [];
      glyphs.push(glyph);
      byCluster.set(glyph.cluster, glyphs);
    }
    const clusters = [...byCluster.keys()].sort((a, b) => a - b);
    clusters.forEach((first, index) => {
      const glyphs = byCluster.get(first)!;
      const last = (clusters[index + 1] ?? end) - 1;
      const covered = Array.from({ length: last - first + 1 }, (_, offset) => first + offset);
      // Drawn from another font.
      if (glyphs.some(({ glyph }) => glyph === 0)) return;
      // A space the font lacks: HarfBuzz draws the font's space in its place.
      if (
        covered.every((at) => WHITE_SPACE.test(chars[at]) || DEFAULT_IGNORABLE.test(chars[at])) &&
        covered.some((at) => own[at] === 0 && !DEFAULT_IGNORABLE.test(chars[at]))
      ) {
        for (const at of covered) result[at] = [];
        substituted = true;
        return;
      }
      const ownGlyphs = covered.filter((at) => !DEFAULT_IGNORABLE.test(chars[at])).map((at) => own[at]);
      const unmoved = glyphs.every(({ xOffset, yOffset }) => xOffset === 0 && yOffset === 0);
      if (unmoved && ownGlyphs.length === glyphs.length && ownGlyphs.every((glyph, at) => glyph === glyphs[at].glyph)) {
        return;
      }
      let pen = 0;
      result[first] = glyphs.map(({ glyph, xAdvance, xOffset, yOffset }) => {
        const placed = { glyph, x: (pen + xOffset) * scale, y: yOffset * scale };
        pen += xAdvance;
        return placed;
      });
      for (const at of covered.slice(1)) result[at] = [];
      substituted = true;
    });
    start = end;
  }
  return substituted ? result : null;
}
