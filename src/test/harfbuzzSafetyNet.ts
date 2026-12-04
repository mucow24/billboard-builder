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
 * export changed.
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
import { lineSubstitutions } from '../editor/text/svgTextGlyphs';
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
 * - composed accents: every change is in a grapheme of a base and marks, or
 *   of a letter that decomposes into them: its own glyphs are removed, and
 *   the precomposed glyph is added at the base's position, or the base and
 *   marks the letter decomposes into, the base at the letter's position;
 * - U+034F: every change is at the combining grapheme joiner or the
 *   characters on either side of it;
 * - Devanagari: every change is at Devanagari text;
 * - the language table: the browser's language is not the default, which
 *   the port shapes in and HarfBuzz, like the canvas, does not (see
 *   `shapeText`), and every change is a glyph swapped for another at the
 *   same place;
 * - other scripts: every change is at text in a script the port leaves alone
 *   (Thai, Hebrew) or at what follows it;
 * - a mark the font lacks: a ligature the port forms before a mark the font
 *   lacks is removed, and the characters' own glyphs are added at their own
 *   places; the mark itself does not change.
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
  /** The font's own glyph for a character (0 where it has none). */
  ownGlyph: (ch: string) => number;
  /** Where `language` is not the default: what the port draws in the default language. */
  beforeInDefaultLanguage?: DrawnGlyph[];
}

const LETTER_SPACINGS = [0, 3];
const FONT_SIZE = 100;
const DEFAULT_LANGUAGE = 'en-US';

const NO_INK = /[\p{Default_Ignorable_Code_Point}\p{White_Space}]/u;
const MARK = /\p{M}/u;
const DEVANAGARI = /\p{Script=Devanagari}/u;
const PORT_SCRIPT = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Georgian}]/u;
const NEUTRAL = /[\p{Script=Common}\p{Script=Inherited}]/u;
const COMBINING_GRAPHEME_JOINER = String.fromCodePoint(0x34f);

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

/**
 * The glyphs `font` draws for `text` as the exporter places them: each
 * character at its pen position, measured by the fake measurer, and the
 * glyphs a font puts in its place relative to that.
 */
export function drawnGlyphs(
  font: OutlineFont,
  ownGlyph: (ch: string) => number,
  text: string,
  letterSpacing: number,
): DrawnGlyph[] {
  const chars = Array.from(text);
  const spacings = graphemeIndexOfCodePoints(text);
  const substitutions = lineSubstitutions(font, text, letterSpacing);
  let units = 0;
  return chars.flatMap((ch, char) => {
    const pen = (units * 10 + spacings[char] * letterSpacing) / FONT_SIZE;
    units += ch.length;
    const entry = substitutions?.[char];
    if (!entry) return [{ glyph: ownGlyph(ch), char, x: pen, y: 0 }];
    return entry.map(({ glyph, x, y }) => ({ glyph, char, x: pen + x, y }));
  });
}

const key = ({ glyph, char, x, y }: DrawnGlyph) => `${glyph}@${char}:${x.toFixed(6)},${y.toFixed(6)}`;
const placeKey = ({ glyph, x, y }: DrawnGlyph) => `${glyph}@${x.toFixed(6)},${y.toFixed(6)}`;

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
  const { text, language, before, after, ownGlyph } = glyphs;
  const chars = Array.from(text);
  const removed = without(before, after);
  const added = without(after, before);
  if (removed.length === 0 && added.length === 0) return 'UNDECLARED';
  const changed = [...removed, ...added];
  const changedChars = new Set(changed.map(({ char }) => char));
  const allAt = (test: (char: number) => boolean) => [...changedChars].every(test);

  // No ink: only the boxes and hyphens of no-ink characters go.
  const noInkGlyphs = new Set(chars.filter((ch) => NO_INK.test(ch)).map(ownGlyph));
  if (added.length === 0 && removed.every(({ glyph }) => noInkGlyphs.has(glyph))) return 'no ink';

  // Marks at their anchors: the same glyphs, only marks moved.
  const markGlyphs = new Set(chars.filter((ch) => MARK.test(ch)).map(ownGlyph));
  if (sameIds(removed, added) && changed.every(({ glyph }) => markGlyphs.has(glyph) && glyph !== 0)) {
    return 'marks now at their anchors';
  }

  // Composed accents, grapheme by grapheme.
  const pieces = graphemes(text);
  const pieceOf: number[] = [];
  const firstChar: number[] = [];
  pieces.forEach((piece, index) => {
    firstChar.push(pieceOf.length);
    pieceOf.push(...Array.from(piece, () => index));
  });
  const composes = (piece: string) =>
    [...piece].some((ch) => MARK.test(ch)) || piece.normalize('NFD') !== piece;
  // Each grapheme of a base and marks, or of a letter that decomposes into
  // them, may be composed, decomposed, or have only its marks moved.
  const pieceExplained = (index: number): 'composed' | 'anchored' | null => {
    const piece = pieces[index];
    if (!composes(piece)) return null;
    const start = firstChar[index];
    const pieceRemoved = removed.filter(({ char }) => pieceOf[char] === index);
    const pieceAdded = added.filter(({ char }) => pieceOf[char] === index);
    const own = new Set([...piece].map(ownGlyph));
    if (!pieceRemoved.every(({ glyph }) => own.has(glyph))) return null;
    if (sameIds(pieceRemoved, pieceAdded) && [...pieceRemoved, ...pieceAdded].every(({ glyph }) => markGlyphs.has(glyph))) {
      return 'anchored';
    }
    const base = before.find(({ char }) => char === start);
    if (!base || pieceAdded.length === 0) return null;
    const composed = ownGlyph(piece.normalize('NFC'));
    if (
      [...piece.normalize('NFC')].length === 1 &&
      composed !== 0 &&
      pieceAdded.length === 1 &&
      pieceAdded[0].glyph === composed &&
      placeKey(pieceAdded[0]) === placeKey({ ...base, glyph: composed })
    ) {
      return 'composed';
    }
    const parts = [...piece.normalize('NFD')].map(ownGlyph);
    return parts.every((glyph) => glyph !== 0) &&
      JSON.stringify(pieceAdded.map(({ glyph }) => glyph)) === JSON.stringify(parts) &&
      placeKey(pieceAdded[0]) === placeKey({ ...base, glyph: parts[0] })
      ? 'composed'
      : null;
  };
  const pieceVerdicts = [...new Set([...changedChars].map((char) => pieceOf[char]))].map(pieceExplained);
  if (pieceVerdicts.every((verdict) => verdict !== null)) {
    return pieceVerdicts.includes('composed') ? 'composed accents' : 'marks now at their anchors';
  }

  // U+034F: only around the joiner.
  const joiners = chars.flatMap((ch, index) => (ch === COMBINING_GRAPHEME_JOINER ? [index] : []));
  if (joiners.length > 0 && allAt((char) => joiners.some((joiner) => Math.abs(char - joiner) <= 1))) return 'U+034F';

  if (allAt((char) => DEVANAGARI.test(chars[char]) || (NEUTRAL.test(chars[char]) && chars.some((ch) => DEVANAGARI.test(ch))))) {
    return 'Devanagari';
  }

  // The language table: in the default language the port draws exactly what HarfBuzz draws.
  const inDefault = glyphs.beforeInDefaultLanguage;
  if (
    language !== DEFAULT_LANGUAGE &&
    inDefault &&
    without(inDefault, after).length === 0 &&
    without(after, inDefault).length === 0
  ) {
    return 'the language table';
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

/** The glyphs each path draws for `text` in the bundled font `file`: for the classifier's tests. */
export function exportGlyphsFor(hb: HarfBuzz, file: string, text: string, letterSpacing = 0): ExportGlyphs {
  const bytes = bytesOf(file);
  const reference = opentype.parse(bytes);
  const ownGlyph = (ch: string) => reference.charToGlyphIndex(ch);
  const before = parseOutlineFont(bytes)!;
  const after = parseOutlineFont(bytes, () => createShapingFont(hb, bytes))!;
  return {
    text,
    language: DEFAULT_LANGUAGE,
    before: drawnGlyphs(before, ownGlyph, text, letterSpacing),
    after: drawnGlyphs(after, ownGlyph, text, letterSpacing),
    ownGlyph,
  };
}

/**
 * Export every font's corpus through both paths and compare. `files` limits
 * the fonts (all bundled ones by default).
 */
export function runSafetyNet(hb: HarfBuzz, files: string[] = bundledFontFiles()): SafetyNetResult {
  const differences: Difference[] = [];
  let compared = 0;
  const navigatorBefore = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let language = DEFAULT_LANGUAGE;
  // The port shapes in the browser's language; HarfBuzz, like the canvas, in none. The corpus's
  // language rules are tried by setting the browser's.
  Object.defineProperty(globalThis, 'navigator', { configurable: true, get: () => ({ language }) });
  try {
    for (const file of files) {
      const bytes = bytesOf(file);
      const reference = opentype.parse(bytes);
      const ownGlyph = (ch: string) => reference.charToGlyphIndex(ch);
      const before = parseOutlineFont(bytes)!;
      const after = parseOutlineFont(bytes, () => createShapingFont(hb, bytes))!;
      for (const entry of corpusOf(file)) {
        language = entry.language;
        for (const letterSpacing of LETTER_SPACINGS) {
          compared += 1;
          const item = createTextItem({ text: entry.text, fontFamily: 'Under test', fontSize: FONT_SIZE, letterSpacing });
          if (svgPathData(before, item) === svgPathData(after, item)) continue;
          const glyphs: ExportGlyphs = {
            text: entry.text,
            language: entry.language,
            before: drawnGlyphs(before, ownGlyph, entry.text, letterSpacing),
            after: drawnGlyphs(after, ownGlyph, entry.text, letterSpacing),
            ownGlyph,
          };
          if (entry.language !== DEFAULT_LANGUAGE) {
            language = DEFAULT_LANGUAGE;
            glyphs.beforeInDefaultLanguage = drawnGlyphs(before, ownGlyph, entry.text, letterSpacing);
            language = entry.language;
          }
          differences.push({
            font: file,
            category: entry.category,
            text: entry.text,
            language: entry.language,
            letterSpacing,
            differenceClass: classifyExport(glyphs),
          });
        }
      }
    }
  } finally {
    if (navigatorBefore) Object.defineProperty(globalThis, 'navigator', navigatorBefore);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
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
    (difference) => difference.differenceClass === 'UNDECLARED' || difference.differenceClass === 'a mark the font lacks',
  );
  if (listed.length > 0) {
    lines.push('', 'Undeclared, and a mark the font lacks:');
    for (const difference of listed) {
      lines.push(
        `- ${difference.differenceClass}: ${difference.font}: ${showText(difference.text)} (${difference.category}, ${difference.language}, letter spacing ${difference.letterSpacing})`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}
