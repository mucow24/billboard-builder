/**
 * Condition J of decision 12 (docs/reviews/plan-to-a-2026-12-03.md, step
 * A10): before the GSUB port is deleted (A11), every bundled font exports the
 * whole corpus of the differential test (src/test/harfbuzzDiff.ts), with
 * letter spacing 0 and not 0, through the old path (the port) and the new
 * one (HarfBuzz), and the SVG path data of the two are compared. Every
 * difference must fall in a declared class; `UNDECLARED` is what does not.
 *
 * Positions come from the same fake measurer on both paths (10 px per
 * character), so a difference is in which glyphs are drawn, or where a glyph
 * goes inside its character's place (a mark at its anchor).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import * as opentype from 'opentype.js';

import { createTextItem } from '../editor/document/documentDefaults';
import type { TextCanvasItem } from '../editor/document/documentTypes';
import { parseOutlineFont } from '../editor/text/glyphOutline';
import { layoutText } from '../editor/text/layoutText';
import { outlineText } from '../editor/text/outlineText';
import { createShapingFont } from '../editor/text/shape';
import type { HarfBuzz } from '../editor/text/shaper';
import { lineSubstitutions } from '../editor/text/svgTextGlyphs';
import type { OutlineFont, TextSubstitutions } from '../editor/text/types';
import { bundledFontFiles, type Category, corpusOf, showText } from './harfbuzzDiff';
import { fakeMeasurer } from './svgExportFakes';

/**
 * The classes a difference may fall in; anything else is `UNDECLARED`:
 *
 * - composed accents: HarfBuzz composes a base and its mark into the font's
 *   precomposed glyph, or decomposes a letter the font lacks into a base and
 *   a mark it has; the port does neither;
 * - Devanagari: conjuncts and reordered vowel signs, which the port leaves out;
 * - U+034F: HarfBuzz joins letters across the combining grapheme joiner, which
 *   the port never looks past;
 * - the language table: HarfBuzz knows a language the port's table lacks;
 * - marks now at their anchors: the same glyphs, a mark placed by HarfBuzz at
 *   its anchor where the port put it one advance on;
 * - no ink: the port draws the own glyph of a character that leaves no ink
 *   (.notdef, a soft hyphen), alone or inside a ligature, where HarfBuzz
 *   draws nothing (the bug PR 6b fixes on the port's side);
 * - other scripts: text in a script the port leaves alone (Thai, Hebrew), or
 *   digits and spaces after it, which HarfBuzz shapes;
 * - a mark the font lacks: HarfBuzz leaves the mark's whole cluster to
 *   another font, base included, where the port joins the base into a
 *   ligature.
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

const LETTER_SPACINGS = [0, 3];
const FONT_SIZE = 100;

const DEFAULT_IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;
const NO_INK = /[\p{Default_Ignorable_Code_Point}\p{White_Space}]/u;
const MARK = /\p{M}/u;
const DEVANAGARI = /\p{Script=Devanagari}/u;
const PORT_SCRIPT = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Georgian}]/u;
const NEUTRAL = /[\p{Script=Common}\p{Script=Inherited}]/u;

function bytesOf(file: string): ArrayBuffer {
  const buffer = readFileSync(resolve('src/assets/fonts', file));
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

function svgPathData(font: OutlineFont, item: TextCanvasItem): string {
  const layout = layoutText(item, { width: 100_000, height: 10_000 }, fakeMeasurer);
  const outline = outlineText(item, layout, { getOutlineFont: () => ({ ok: true, font }) }, fakeMeasurer);
  if (!outline.ok) return `(no outline: ${outline.reason})`;
  return outline.pieces.flatMap((piece) => [piece.groups.own, piece.groups.fallback]).flatMap((group) => group?.paths ?? []).join(' ');
}

/** Each character's script, the port's way: neutral characters take the letter's before them. */
function inPortScript(chars: string[]): boolean[] {
  let current = true;
  const first = chars.find((ch) => !NEUTRAL.test(ch));
  if (first) current = PORT_SCRIPT.test(first);
  return chars.map((ch) => (NEUTRAL.test(ch) ? current : (current = PORT_SCRIPT.test(ch))));
}

/** Why the two paths draw `text` differently, from what each substitutes at which character. */
function classify(
  reference: opentype.Font,
  text: string,
  language: string,
  before: TextSubstitutions | null,
  after: TextSubstitutions | null,
): DifferenceClass {
  const chars = Array.from(text);
  // The own glyphs of characters that leave no ink: the port keeps them, also
  // inside a ligature's glyphs; HarfBuzz draws nothing for them.
  const noInkGlyphs = new Set(chars.filter((ch) => NO_INK.test(ch)).map((ch) => reference.charToGlyphIndex(ch)));
  const ids = (substitutions: TextSubstitutions | null, inked: boolean) =>
    chars.map((ch, index) =>
      (substitutions?.[index]?.map(({ glyph }) => glyph) ?? [reference.charToGlyphIndex(ch)]).filter(
        (glyph) => !inked || !(noInkGlyphs.has(glyph) || (NO_INK.test(ch) && DEFAULT_IGNORABLE.test(ch))),
      ),
    );
  const differ = (inked: boolean) => {
    const [idsBefore, idsAfter] = [ids(before, inked), ids(after, inked)];
    return chars
      .map((_, index) => index)
      .filter((index) => JSON.stringify(idsBefore[index]) !== JSON.stringify(idsAfter[index]));
  };
  const differing = differ(false);
  const differingInk = differ(true);
  const placed = chars
    .map((_, index) => index)
    .filter((index) => JSON.stringify(before?.[index] ?? null) !== JSON.stringify(after?.[index] ?? null));
  const portScript = inPortScript(chars);
  const portIds = ids(before, false);

  if (chars.includes(String.fromCodePoint(0x34f)) && differingInk.some((index) => !NO_INK.test(chars[index]))) {
    return 'U+034F';
  }
  if (placed.some((index) => DEVANAGARI.test(chars[index]))) return 'Devanagari';
  if (placed.some((index) => !portScript[index])) return 'other scripts';
  const sameSequence = (inked: boolean) =>
    JSON.stringify(ids(before, inked).flat()) === JSON.stringify(ids(after, inked).flat());
  if (chars.some((ch) => NO_INK.test(ch)) && differing.length > 0 && sameSequence(true)) return 'no ink';
  if (differing.length === 0 || sameSequence(false)) {
    const moved = after?.some((entry) => entry?.some(({ x, y }, at) => y !== 0 || (at === 0 && x !== 0)));
    return moved || chars.some((ch) => MARK.test(ch)) ? 'marks now at their anchors' : 'UNDECLARED';
  }
  // A mark the font lacks, which HarfBuzz leaves to another font with its base.
  if (
    chars.some(
      (ch, index) => MARK.test(ch) && !NO_INK.test(ch) && reference.charToGlyphIndex(ch) === 0 && !after?.[index],
    )
  ) {
    return 'a mark the font lacks';
  }
  if (
    differingInk.some(
      (index) =>
        MARK.test(chars[index]) ||
        chars[index].normalize('NFD') !== chars[index] ||
        (portIds[index].length === 1 && portIds[index][0] === 0),
    )
  ) {
    return 'composed accents';
  }
  if (language !== 'en-US') return 'the language table';
  return 'UNDECLARED';
}

/**
 * Export every font's corpus through both paths and compare. `files` limits
 * the fonts (all bundled ones by default).
 */
export function runSafetyNet(hb: HarfBuzz, files: string[] = bundledFontFiles()): SafetyNetResult {
  const differences: Difference[] = [];
  let compared = 0;
  const navigatorBefore = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let language = 'en-US';
  // Both paths shape in the browser's language: the corpus's language rules are tried by setting it.
  Object.defineProperty(globalThis, 'navigator', { configurable: true, get: () => ({ language }) });
  try {
    for (const file of files) {
      const bytes = bytesOf(file);
      const reference = opentype.parse(bytes);
      const before = parseOutlineFont(bytes)!;
      const after = parseOutlineFont(bytes, () => createShapingFont(hb, bytes))!;
      for (const entry of corpusOf(file)) {
        language = entry.language;
        for (const letterSpacing of LETTER_SPACINGS) {
          compared += 1;
          const item = createTextItem({ text: entry.text, fontFamily: 'Under test', fontSize: FONT_SIZE, letterSpacing });
          if (svgPathData(before, item) === svgPathData(after, item)) continue;
          differences.push({
            font: file,
            category: entry.category,
            text: entry.text,
            language: entry.language,
            letterSpacing,
            differenceClass: classify(
              reference,
              entry.text,
              entry.language,
              lineSubstitutions(before, entry.text, letterSpacing),
              lineSubstitutions(after, entry.text, letterSpacing),
            ),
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
    `| Class | Fonts | Strings | Exports | ${categories.join(' | ')} |`,
    `|---|---:|---:|---:|${categories.map(() => '---:').join('|')}|`,
  ];
  for (const differenceClass of classes) {
    const members = result.differences.filter((difference) => difference.differenceClass === differenceClass);
    lines.push(
      `| ${differenceClass} | ${new Set(members.map((member) => member.font)).size} | ${
        new Set(members.map((member) => `${member.text}|${member.language}`)).size
      } | ${members.length} | ${categories
        .map((category) => count((difference) => difference.differenceClass === differenceClass && difference.category === category))
        .join(' | ')} |`,
    );
  }
  const undeclared = result.differences.filter((difference) => difference.differenceClass === 'UNDECLARED');
  if (undeclared.length > 0) {
    lines.push('', 'Undeclared:');
    for (const difference of undeclared) {
      lines.push(
        `- ${difference.font}: ${showText(difference.text)} (${difference.category}, ${difference.language}, letter spacing ${difference.letterSpacing})`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}
