/**
 * Condition J of decision 12 (docs/reviews/plan-to-a-2026-12-03.md, step
 * A10): before the GSUB port is deleted (A11), every bundled font exports the
 * whole corpus of the differential test (src/test/harfbuzzDiff.ts), with
 * letter spacing 0 and not 0, through the old path (the port) and the new
 * one (HarfBuzz), and the SVG path data of the two are compared. Every
 * difference must fall in a declared class; `UNDECLARED` is what does not.
 *
 * A class is judged on the change, not on the input: each path's export is
 * taken apart into the glyphs it draws, each with its id, the character it
 * is drawn for and where it goes, and the glyphs one path draws and the other
 * does not must be exactly what the class explains, with nothing else in the
 * export changed. Where a class pins what HarfBuzz draws, the expected glyphs
 * come from the font (its cmap, at the measured places), never from
 * HarfBuzz's own output.
 *
 * Both paths share one fake measurer (10 px per UTF-16 unit, the letter
 * spacing per grapheme), so the comparison proves nothing about the positions
 * between characters: by design those come only from the canvas's measure
 * (`kernedOffsets`), on both paths alike. It proves which glyphs are drawn,
 * and where a glyph goes inside its character's place.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import * as opentype from 'opentype.js';

import { createTextItem } from '../editor/document/documentDefaults';
import type { TextCanvasItem } from '../editor/document/documentTypes';
import { parseOutlineFont } from '../editor/text/glyphOutline';
import { graphemeIndexOfCodePoints, graphemes } from '../editor/text/graphemes';
import { layoutText } from '../editor/text/layoutText';
import { outlineText } from '../editor/text/outlineText';
import { createShapingFont } from '../editor/text/shape';
import type { HarfBuzz } from '../editor/text/shaper';
import { drawsNothing, lineSubstitutions } from '../editor/text/svgTextGlyphs';
import type { OutlineFont } from '../editor/text/types';
import { bundledFontFiles, type Category, corpusOf, showText } from './harfbuzzDiff';
import { fakeMeasurer } from './svgExportFakes';

/**
 * The classes a difference may fall in; anything else is `UNDECLARED`. Each
 * is a rule about the glyphs the port draws and HarfBuzz does not (removed)
 * and the other way round (added), positions included:
 *
 * - no ink: nothing is added, and everything removed is the own glyph of a
 *   character that leaves no ink (.notdef, a soft hyphen's hyphen), alone or
 *   inside a ligature: the rest of the export is identical once it is gone;
 * - marks now at their anchors: the same glyph ids are removed as added, all
 *   of them marks' own glyphs; the bases do not move;
 * - composed accents: every change is in a grapheme with a combining mark,
 *   where HarfBuzz draws the font's glyph for the grapheme's composed form at
 *   the base's place, or the base's own glyph at the base's place and the
 *   marks' own glyphs (wherever their anchors put them), whatever the port
 *   drew there; or in a precomposed letter the font has no glyph for, where
 *   the port drew the box and HarfBuzz the font's own glyphs for the base
 *   and marks it decomposes into, the base at its place.
 *   Every other character draws exactly as before. An export may combine
 *   this with the language table, each changed character explained by
 *   exactly one of the two;
 * - U+034F: every change is at the combining grapheme joiner or the
 *   characters on either side of it;
 * - Devanagari: every change is at Devanagari text;
 * - the language table: the browser's language is not the default, which
 *   the port shapes in and HarfBuzz, like the canvas, does not (see
 *   `shapeText`), and in the default language the port draws what HarfBuzz
 *   draws;
 * - other scripts: every change is at text in a script the port leaves alone
 *   (Thai, Hebrew) or at what follows it;
 * - a mark the font lacks: a ligature the port forms before a mark the font
 *   lacks is removed, and the characters' own glyphs are added at their own
 *   places; the mark itself does not change;
 * - own glyphs back at their own characters: around a character that leaves
 *   no ink, the port drew the same own glyphs grouped at the first character
 *   (placed one advance on); HarfBuzz draws each character's own glyph at its
 *   own measured place, and nothing for the invisible character;
 * - a ligature undone by an accent: the port formed a ligature reaching into
 *   a grapheme that a combining mark composes (f + i + acute); HarfBuzz draws
 *   that grapheme as composed accents, and the characters before it as their
 *   own glyphs at their own places, as the browser does.
 *
 * A precomposed letter counts as having a combining mark when its NFD form
 * has one; HarfBuzz may draw it from its parts only where the font lacks it.
 */
export const DECLARED_CLASSES = [
  'composed accents',
  'Devanagari',
  'U+034F',
  'the language table',
  'marks now at their anchors',
  'no ink',
  'other scripts',
  'a mark the font lacks',
  'own glyphs back at their own characters',
  'a ligature undone by an accent',
] as const;
export type DifferenceClass = (typeof DECLARED_CLASSES)[number] | 'UNDECLARED';

export interface Difference {
  font: string;
  category: Category;
  text: string;
  language: string;
  letterSpacing: number;
  differenceClass: DifferenceClass;
}

export interface SafetyNetResult {
  /** Exports compared: font, string and letter spacing. */
  compared: number;
  differences: Difference[];
}

/** A glyph an export draws: its id, the character it is drawn for, and its origin in em on the line. */
export interface DrawnGlyph {
  glyph: number;
  char: number;
  x: number;
  y: number;
}

/** What `classifyExport` judges: a text and the glyphs each path draws for it. */
export interface ExportGlyphs {
  text: string;
  language: string;
  before: DrawnGlyph[];
  after: DrawnGlyph[];
  /** Each character's measured pen position, in em: where both paths start its glyphs. */
  pens: number[];
  /** The font's own glyph for a character (0 where it has none). */
  ownGlyph: (ch: string) => number;
  /** Where `language` is not the default: what the port draws in the default language. */
  beforeInDefaultLanguage?: DrawnGlyph[];
}

const LETTER_SPACINGS = [0, 3];
const FONT_SIZE = 100;
const DEFAULT_LANGUAGE = 'en-US';

const NO_INK = /[\p{Default_Ignorable_Code_Point}\p{White_Space}]/u;
const DEFAULT_IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;
const MARK = /\p{M}/u;
const DEVANAGARI = /\p{Script=Devanagari}/u;
const PORT_SCRIPT = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Georgian}]/u;
const NEUTRAL = /[\p{Script=Common}\p{Script=Inherited}]/u;
const COMBINING_GRAPHEME_JOINER = String.fromCodePoint(0x34f);
const TAB = String.fromCharCode(0x09);

function bytesOf(file: string): ArrayBuffer {
  const buffer = readFileSync(resolve('src/assets/fonts', file));
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

function svgPathData(font: OutlineFont, item: TextCanvasItem): string {
  const layout = layoutText(item, { width: 100_000, height: 10_000 }, fakeMeasurer);
  const outline = outlineText(item, layout, { getOutlineFont: () => ({ ok: true, font }) }, fakeMeasurer);
  if (!outline.ok) return `(no outline: ${outline.reason})`;
  return outline.pieces
    .flatMap((piece) => [piece.groups.own, piece.groups.fallback])
    .flatMap((group) => group?.paths ?? [])
    .join(' ');
}

/** Each character's pen position in em, as the fake measurer places it: 10 px per UTF-16 unit, spacing per grapheme. */
function pensOf(text: string, letterSpacing: number): number[] {
  const spacings = graphemeIndexOfCodePoints(text);
  let units = 0;
  return Array.from(text, (ch, char) => {
    const pen = (units * 10 + spacings[char] * letterSpacing) / FONT_SIZE;
    units += ch.length;
    return pen;
  });
}

/**
 * The glyphs `font` draws for `text` as the exporter places them: each
 * character at its pen position, measured by the fake measurer, and the
 * glyphs a font puts in its place relative to that. A character left to its
 * own glyph is drawn as `glyphsPath` draws it: nothing where it draws nothing
 * (`drawsNothing`: a default ignorable, a space or tab the font lacks), and a
 * tab as the font's space.
 */
function drawnGlyphs(
  font: OutlineFont,
  ownGlyph: (ch: string) => number,
  text: string,
  letterSpacing: number,
): DrawnGlyph[] {
  const pens = pensOf(text, letterSpacing);
  const substitutions = lineSubstitutions(font, text, letterSpacing);
  return Array.from(text).flatMap((ch, char) => {
    const entry = substitutions?.[char];
    if (!entry) {
      if (drawsNothing(font, ch)) return [];
      return [{ glyph: ownGlyph(ch === TAB ? ' ' : ch), char, x: pens[char], y: 0 }];
    }
    return entry.map(({ glyph, x, y }) => ({ glyph, char, x: pens[char] + x, y }));
  });
}

const key = ({ glyph, char, x, y }: DrawnGlyph) => `${glyph}@${char}:${x.toFixed(6)},${y.toFixed(6)}`;

/** The glyphs of `from` that `other` does not draw, as a multiset by glyph, character and place. */
function without(from: DrawnGlyph[], other: DrawnGlyph[]): DrawnGlyph[] {
  const left = new Map<string, number>();
  for (const glyph of other) left.set(key(glyph), (left.get(key(glyph)) ?? 0) + 1);
  return from.filter((glyph) => {
    const count = left.get(key(glyph)) ?? 0;
    if (count === 0) return true;
    left.set(key(glyph), count - 1);
    return false;
  });
}

const sameGlyphs = (a: DrawnGlyph[], b: DrawnGlyph[]) => without(a, b).length === 0 && without(b, a).length === 0;

const sameIds = (a: DrawnGlyph[], b: DrawnGlyph[]) =>
  JSON.stringify(a.map(({ glyph }) => glyph).sort((x, y) => x - y)) ===
  JSON.stringify(b.map(({ glyph }) => glyph).sort((x, y) => x - y));

/** Each character's script, the port's way: neutral characters take the letter's before them. */
function inPortScript(chars: string[]): boolean[] {
  const first = chars.find((ch) => !NEUTRAL.test(ch));
  let current = first ? PORT_SCRIPT.test(first) : true;
  return chars.map((ch) => (NEUTRAL.test(ch) ? current : (current = PORT_SCRIPT.test(ch))));
}

/** Why the two paths draw `glyphs.text` differently: the class that explains every change, or `UNDECLARED`. */
export function classifyExport(glyphs: ExportGlyphs): DifferenceClass {
  const { text, language, before, after, pens, ownGlyph } = glyphs;
  const chars = Array.from(text);
  const removed = without(before, after);
  const added = without(after, before);
  if (removed.length === 0 && added.length === 0) return 'UNDECLARED';
  const changed = [...removed, ...added];
  const changedChars = new Set(changed.map(({ char }) => char));
  const allAt = (test: (char: number) => boolean) => [...changedChars].every(test);
  const at = (list: DrawnGlyph[], char: number) => list.filter((glyph) => glyph.char === char);

  // No ink: only the boxes and hyphens of no-ink characters go.
  const noInkGlyphs = new Set(chars.filter((ch) => NO_INK.test(ch)).map(ownGlyph));
  if (added.length === 0 && removed.every(({ glyph }) => noInkGlyphs.has(glyph))) return 'no ink';

  // Marks at their anchors: the same glyphs, only marks moved.
  const markGlyphs = new Set(chars.filter((ch) => MARK.test(ch)).map(ownGlyph));
  if (sameIds(removed, added) && changed.every(({ glyph }) => markGlyphs.has(glyph) && glyph !== 0)) {
    return 'marks now at their anchors';
  }

  // The language table, alone: in the default language the port draws exactly what HarfBuzz draws.
  const inDefault = glyphs.beforeInDefaultLanguage;
  if (language !== DEFAULT_LANGUAGE && inDefault && sameGlyphs(inDefault, after)) return 'the language table';

  // Composed accents, grapheme by grapheme, alone or with the language table.
  const pieces = graphemes(text);
  const pieceOf: number[] = [];
  const firstChar: number[] = [];
  pieces.forEach((piece, index) => {
    firstChar.push(pieceOf.length);
    pieceOf.push(...Array.from(piece, () => index));
  });
  const inPiece = (list: DrawnGlyph[], index: number) => list.filter(({ char }) => pieceOf[char] === index);
  /** What HarfBuzz should draw for grapheme `index` decomposed: the base at its place, the marks' own glyphs. */
  const decomposedAs = (index: number, pieceAfter: DrawnGlyph[]) => {
    const start = firstChar[index];
    const parts = [...pieces[index].normalize('NFD')].map(ownGlyph);
    if (parts.some((glyph) => glyph === 0) || pieceAfter.length !== parts.length) return false;
    const base: DrawnGlyph = { glyph: parts[0], char: start, x: pens[start], y: 0 };
    return (
      key(pieceAfter[0]) === key(base) &&
      JSON.stringify(pieceAfter.slice(1).map(({ glyph }) => glyph)) === JSON.stringify(parts.slice(1))
    );
  };
  /** The grapheme's change is a composition, a decomposition, or its marks moved: judged against the font. */
  const composedPiece = (index: number): 'composed' | 'anchored' | null => {
    const piece = pieces[index];
    const start = firstChar[index];
    const pieceBefore = inPiece(before, index);
    const pieceAfter = inPiece(after, index);
    if ([...piece].some((ch) => MARK.test(ch) && !NO_INK.test(ch))) {
      // Whatever the port drew here; HarfBuzz must draw what the font says.
      const composed = piece.normalize('NFC');
      const composedGlyph = [...composed].length === 1 ? ownGlyph(composed) : 0;
      if (composedGlyph !== 0 && sameGlyphs(pieceAfter, [{ glyph: composedGlyph, char: start, x: pens[start], y: 0 }])) {
        return 'composed';
      }
      if (!decomposedAs(index, pieceAfter)) return null;
      return sameIds(pieceBefore, pieceAfter) ? 'anchored' : 'composed';
    }
    // A precomposed letter whose NFD form has a mark, which the font lacks (the
    // port drew the box) and HarfBuzz builds from the font's own parts. A
    // letter the font has, decomposed, is not explained.
    if (piece.normalize('NFD') === piece || ownGlyph(piece) !== 0) return null;
    if (![...piece.normalize('NFD')].some((ch) => MARK.test(ch))) return null;
    if (!pieceBefore.every(({ glyph }) => glyph === 0)) return null;
    return decomposedAs(index, pieceAfter) ? 'composed' : null;
  };
  /**
   * A ligature of the port's that reached into the next grapheme, which a
   * combining mark composes: HarfBuzz draws the characters before that
   * grapheme as their own glyphs, each at its own place.
   */
  const ligatureUndone = (index: number) => {
    const next = index + 1;
    if (next >= pieces.length || composedPiece(next) === null) return false;
    // The port drew nothing at the next grapheme's base: the ligature covered it.
    if (at(before, firstChar[next]).length > 0) return false;
    const members = Array.from(pieces[index], (_, offset) => firstChar[index] + offset);
    return members.every((char) =>
      sameGlyphs(at(after, char), [{ glyph: ownGlyph(chars[char]), char, x: pens[char], y: 0 }]),
    );
  };
  const languageExplains = (index: number) =>
    language !== DEFAULT_LANGUAGE &&
    inDefault !== undefined &&
    [...changedChars]
      .filter((char) => pieceOf[char] === index)
      .every((char) => sameGlyphs(at(inDefault, char), at(after, char)));
  const pieceVerdicts = [...new Set([...changedChars].map((char) => pieceOf[char]))].map((index) => {
    const composed = composedPiece(index) ?? (ligatureUndone(index) ? 'undone' : null);
    const byLanguage = languageExplains(index);
    if (composed && byLanguage) return null;
    return composed ?? (byLanguage ? 'language' : null);
  });
  if (pieceVerdicts.every((verdict) => verdict !== null)) {
    if (pieceVerdicts.every((verdict) => verdict === 'anchored')) return 'marks now at their anchors';
    if (pieceVerdicts.every((verdict) => verdict === 'language')) return 'the language table';
    if (pieceVerdicts.includes('undone')) return 'a ligature undone by an accent';
    return 'composed accents';
  }

  // Own glyphs back at their own characters, around an invisible character.
  if (chars.some((ch) => DEFAULT_IGNORABLE.test(ch))) {
    const letters = [...changedChars].filter((char) => !DEFAULT_IGNORABLE.test(chars[char])).sort((a, b) => a - b);
    const backHome =
      letters.length > 0 &&
      allAt((char) =>
        DEFAULT_IGNORABLE.test(chars[char])
          ? at(after, char).length === 0
          : sameGlyphs(at(after, char), [{ glyph: ownGlyph(chars[char]), char, x: pens[char], y: 0 }]),
      );
    // The port drew the same own glyphs, only elsewhere.
    const portIds = before
      .filter(({ char }) => changedChars.has(char))
      .map(({ glyph }) => glyph)
      .filter((glyph) => !noInkGlyphs.has(glyph));
    const ownIds = letters.map((char) => ownGlyph(chars[char]));
    if (backHome && JSON.stringify(portIds) === JSON.stringify(ownIds)) return 'own glyphs back at their own characters';
  }

  // U+034F: only around the joiner.
  const joiners = chars.flatMap((ch, index) => (ch === COMBINING_GRAPHEME_JOINER ? [index] : []));
  if (joiners.length > 0 && allAt((char) => joiners.some((joiner) => Math.abs(char - joiner) <= 1))) return 'U+034F';

  if (
    allAt(
      (char) => DEVANAGARI.test(chars[char]) || (NEUTRAL.test(chars[char]) && chars.some((ch) => DEVANAGARI.test(ch))),
    )
  ) {
    return 'Devanagari';
  }

  const portScript = inPortScript(chars);
  if (allAt((char) => !portScript[char])) return 'other scripts';

  // A mark the font lacks: a ligature before it falls apart into the characters' own glyphs.
  const missingMarks = chars.flatMap((ch, index) => (MARK.test(ch) && ownGlyph(ch) === 0 ? [index] : []));
  if (
    missingMarks.length > 0 &&
    removed.length === 1 &&
    removed[0].char < missingMarks[0] &&
    added.every((glyph) => glyph.glyph === ownGlyph(chars[glyph.char]) && glyph.char < missingMarks[0]) &&
    added.length === missingMarks[0] - removed[0].char &&
    !changedChars.has(missingMarks[0])
  ) {
    return 'a mark the font lacks';
  }
  return 'UNDECLARED';
}

/**
 * Run `run` with the browser's language under its control: `setLanguage`
 * changes what `navigator.language` answers, which the port shapes in.
 */
function withBrowserLanguage<T>(run: (setLanguage: (language: string) => void) => T): T {
  const navigatorBefore = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let language = DEFAULT_LANGUAGE;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, get: () => ({ language }) });
  try {
    return run((next) => {
      language = next;
    });
  } finally {
    if (navigatorBefore) Object.defineProperty(globalThis, 'navigator', navigatorBefore);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
}

/**
 * The glyphs each path draws for `text`, in `language` for the port (HarfBuzz,
 * like the canvas, shapes in none), and the port's in the default language.
 */
function exportGlyphs(
  fonts: { before: OutlineFont; after: OutlineFont; ownGlyph: (ch: string) => number },
  text: string,
  language: string,
  letterSpacing: number,
  setLanguage: (language: string) => void,
): ExportGlyphs {
  const { before, after, ownGlyph } = fonts;
  setLanguage(language);
  const glyphs: ExportGlyphs = {
    text,
    language,
    before: drawnGlyphs(before, ownGlyph, text, letterSpacing),
    after: drawnGlyphs(after, ownGlyph, text, letterSpacing),
    pens: pensOf(text, letterSpacing),
    ownGlyph,
  };
  if (language !== DEFAULT_LANGUAGE) {
    setLanguage(DEFAULT_LANGUAGE);
    glyphs.beforeInDefaultLanguage = drawnGlyphs(before, ownGlyph, text, letterSpacing);
    setLanguage(language);
  }
  return glyphs;
}

function fontsOf(hb: HarfBuzz, file: string) {
  const bytes = bytesOf(file);
  const reference = opentype.parse(bytes);
  return {
    before: parseOutlineFont(bytes)!,
    after: parseOutlineFont(bytes, () => createShapingFont(hb, bytes))!,
    ownGlyph: (ch: string) => reference.charToGlyphIndex(ch),
  };
}

/** The glyphs each path draws for `text` in the bundled font `file`: for the classifier's tests. */
export function exportGlyphsFor(
  hb: HarfBuzz,
  file: string,
  text: string,
  letterSpacing = 0,
  language = DEFAULT_LANGUAGE,
): ExportGlyphs {
  const fonts = fontsOf(hb, file);
  return withBrowserLanguage((setLanguage) => exportGlyphs(fonts, text, language, letterSpacing, setLanguage));
}

/**
 * Export every font's corpus through both paths and compare. `files` limits
 * the fonts (all bundled ones by default).
 */
export function runSafetyNet(hb: HarfBuzz, files: string[] = bundledFontFiles()): SafetyNetResult {
  const differences: Difference[] = [];
  let compared = 0;
  // The port shapes in the browser's language; HarfBuzz, like the canvas, in none. The corpus's
  // language rules are tried by setting the browser's.
  withBrowserLanguage((setLanguage) => {
    for (const file of files) {
      const fonts = fontsOf(hb, file);
      for (const entry of corpusOf(file)) {
        setLanguage(entry.language);
        for (const letterSpacing of LETTER_SPACINGS) {
          compared += 1;
          const item = createTextItem({ text: entry.text, fontFamily: 'Under test', fontSize: FONT_SIZE, letterSpacing });
          if (svgPathData(fonts.before, item) === svgPathData(fonts.after, item)) continue;
          differences.push({
            font: file,
            category: entry.category,
            text: entry.text,
            language: entry.language,
            letterSpacing,
            differenceClass: classifyExport(exportGlyphs(fonts, entry.text, entry.language, letterSpacing, setLanguage)),
          });
        }
      }
    }
  });
  return { compared, differences };
}

/** The table for the planning session: differences by class and category, then every undeclared one. */
export function safetyNetTable(result: SafetyNetResult): string {
  const classes = [...DECLARED_CLASSES, 'UNDECLARED' as const];
  const categories = [...new Set(result.differences.map((difference) => difference.category))];
  const count = (predicate: (difference: Difference) => boolean) => result.differences.filter(predicate).length;
  const lines = [
    `${result.compared} exports compared, ${result.differences.length} differ`,
    '',
    'Both paths shared one fake measurer, so this proves nothing about the positions between characters:',
    'by design those come only from the canvas measure (kernedOffsets), on both paths alike.',
    '',
    `| Class | Fonts | Strings | Exports | ${categories.join(' | ')} |`,
    `|---|---:|---:|---:|${categories.map(() => '---:').join('|')}|`,
  ];
  for (const differenceClass of classes) {
    const members = result.differences.filter((difference) => difference.differenceClass === differenceClass);
    lines.push(
      `| ${differenceClass} | ${new Set(members.map((member) => member.font)).size} | ${
        new Set(members.map((member) => `${member.text}|${member.language}`)).size
      } | ${members.length} | ${categories
        .map((category) =>
          count((difference) => difference.differenceClass === differenceClass && difference.category === category),
        )
        .join(' | ')} |`,
    );
  }
  const listed = result.differences.filter(
    (difference) =>
      difference.differenceClass === 'UNDECLARED' ||
      difference.differenceClass === 'a mark the font lacks' ||
      difference.differenceClass === 'own glyphs back at their own characters',
  );
  if (listed.length > 0) {
    lines.push('', 'Undeclared, a mark the font lacks, and own glyphs back at their own characters:');
    for (const difference of listed) {
      lines.push(
        `- ${difference.differenceClass}: ${difference.font}: ${showText(difference.text)} (${difference.category}, ${difference.language}, letter spacing ${difference.letterSpacing})`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}
