import { describe, expect, it, vi } from 'vitest';

import type { TextCanvasItem } from '../../document/documentTypes';
import { exportTextSvg } from '../../../test/exportTextSvg';
import { fakeMeasurer } from '../../../test/svgExportFakes';
import type {
  FallbackOutline,
  GlyphPathStyle,
  OutlineFont,
  SubstituteGlyph,
  SyntheticFontStyle,
  TextMeasure,
  TextSubstitutions,
} from '../../text/types';

// The fake measurer gives every character (UTF-16 unit) 10px. The text's own
// font draws 10px boxes; the fallback draws 20px boxes for characters and boxes
// as wide as the glyph index for substituted glyphs, so the width of a box tells
// which font drew it.

const chars = (...codePoints: number[]) => String.fromCodePoint(...codePoints);

const SMILE = chars(0x1f600); // two UTF-16 units: 20px
const MAN = chars(0x1f468);
const WOMAN = chars(0x1f469);
const ZWJ = chars(0x200d);
const KEYCAP = chars(0x20e3);
const ENCLOSING_CIRCLE = chars(0x20dd);
const POINTING_UP = chars(0x261d); // one UTF-16 unit: 10px
const MEDIUM_SKIN = chars(0x1f3fd);
const FAMILY_GLYPH = 70;

interface GlyphCall {
  glyph: string | number;
  style?: GlyphPathStyle;
}

/**
 * The text's own font: every character below U+2000, which takes in the digits
 * but not the keycap mark, and the index pointing up, without its skin tones.
 */
function ownFont(calls: GlyphCall[] = []): OutlineFont {
  return {
    unitsPerEm: 1000,
    glyphPath: (glyph: string | number, _size: number, penX: number, baselineY: number, style?: GlyphPathStyle) => {
      calls.push({ glyph, style });
      return glyph === ' ' ? null : `M${penX} ${baselineY}h10v-10h-10Z`;
    },
    hasGlyph: (ch: string) => (ch.codePointAt(0) ?? 0) < 0x2000 || ch === POINTING_UP,
    substitutions: () => null,
    chainsText: () => false,
  };
}

/**
 * The emoji fallback: everything from U+2000 on, so no digit (the bundled one is
 * used for nothing below U+80), and a family glyph for man + joiner + woman.
 */
function fallbackFont(calls: GlyphCall[] = [], asked: string[] = []): OutlineFont {
  return {
    unitsPerEm: 1000,
    glyphPath: (glyph: string | number, _size: number, penX: number, baselineY: number, style?: GlyphPathStyle) => {
      calls.push({ glyph, style });
      if (glyph === ZWJ) return null;
      const width = typeof glyph === 'number' ? glyph : 20;
      return `M${penX} ${baselineY}h${width}v-10h-${width}Z`;
    },
    hasGlyph: (ch: string) => (ch.codePointAt(0) ?? 0) >= 0x2000,
    chainsText: () => false,
    substitutions(text): TextSubstitutions | null {
      asked.push(text);
      const list = [...text];
      const out: (SubstituteGlyph[] | null)[] = list.map(() => null);
      let any = false;
      list.forEach((ch, index) => {
        if (ch === MAN && list[index + 1] === ZWJ && list[index + 2] === WOMAN) {
          out[index] = [{ glyph: FAMILY_GLYPH, x: 0, y: 0 }];
          out[index + 1] = [];
          out[index + 2] = [];
          any = true;
        }
      });
      return any ? out : null;
    },
  };
}

function exportText(
  overrides: Partial<TextCanvasItem>,
  fonts: { own?: OutlineFont; synthetic?: SyntheticFontStyle; fallback?: FallbackOutline | null } = {},
  measurer?: TextMeasure,
): string {
  const fallback = fonts.fallback === undefined ? { font: fallbackFont() } : fonts.fallback;
  return exportTextSvg(
    { id: 'text', ...overrides },
    { font: fonts.own ?? ownFont(), synthetic: fonts.synthetic, fallback: fallback ?? undefined, measurer },
  );
}

/** The `<path>` elements of the export, each with its glyph boxes as [penX, width]. */
function pathElements(svg: string) {
  return [...svg.matchAll(/<path d="([^"]+)"([^>]*)\/>/g)].map((match) => ({
    boxes: [...match[1].matchAll(/M(-?\d+(?:\.\d+)?) -?\d+(?:\.\d+)?h(\d+(?:\.\d+)?)/g)].map((box) => [
      Number(box[1]),
      Number(box[2]),
    ]),
    attributes: match[2],
  }));
}

const left = { align: 'left' as const, padding: { top: 0, right: 0, bottom: 0, left: 0 }, width: 1000 };

describe('svgText with the emoji fallback', () => {
  it('outlines what the font lacks from the fallback, in a path of its own', () => {
    const paths = pathElements(exportText({ ...left, text: `Hi ${SMILE}!` }));

    expect(paths.map((path) => path.boxes)).toEqual([
      // H, i, and the ! after the emoji: the emoji is 20px wide to the measurer.
      [
        [0, 10],
        [10, 10],
        [50, 10],
      ],
      [[30, 20]],
    ]);
  });

  // Decision 13: it drew the item font's missing-glyph box before.
  it('refuses a character the item font lacks when there is no fallback', () => {
    expect(pathElements(exportText({ ...left, text: `Hi ${SMILE}` }, { fallback: null }))).toEqual([]);
    expect(pathElements(exportText({ ...left, text: 'Hi' }, { fallback: null }))).toHaveLength(1);
  });

  it('applies the fallback font\'s substitutions to the run it draws, joining an emoji sequence', () => {
    const asked: string[] = [];
    const svg = exportText(
      { ...left, text: `a ${MAN}${ZWJ}${WOMAN} b` },
      { fallback: { font: fallbackFont([], asked) } },
    );

    expect(asked).toEqual([`${MAN}${ZWJ}${WOMAN}`]);
    expect(pathElements(svg).map((path) => path.boxes)).toEqual([
      [
        [0, 10],
        // a (10) + space (10) + man (20) + joiner (10) + woman (20)
        [80, 10],
      ],
      [[20, FAMILY_GLYPH]],
    ]);
  });

  it('draws a whole grapheme from the fallback when the item font lacks part of it, as a hand with a skin tone', () => {
    const svg = exportText({ ...left, text: `${POINTING_UP}${MEDIUM_SKIN} ${POINTING_UP}` });

    expect(pathElements(svg).map((path) => path.boxes)).toEqual([
      // The lone hand stays in the item font: hand (10) + skin tone (20) + space (10).
      [[40, 10]],
      // The first hand and its skin tone.
      [
        [0, 20],
        [10, 20],
      ],
    ]);
  });

  // A with an enclosing circle: the fallback has the circle but not the A, so
  // the grapheme stays in the item font, which lacks the circle. The canvas
  // takes it from a font of the system; the export refuses it (decision 13).
  it('refuses a grapheme that neither the item font nor the fallback has whole', () => {
    expect(pathElements(exportText({ ...left, text: `A${ENCLOSING_CIRCLE} A` }))).toEqual([]);
  });

  it('draws a keycap from the fallback as the one private-use character the canvas is given', () => {
    const svg = exportText({ ...left, text: `1${KEYCAP} 1` });

    expect(pathElements(svg).map((path) => path.boxes)).toEqual([
      // The lone 1, after the keycap's character (two UTF-16 units) and the space.
      [[30, 10]],
      [[0, 20]],
    ]);
  });

  it('fakes bold on the fallback glyphs alone when only the fallback lacks a bold face', () => {
    const svg = exportText(
      { ...left, text: `Hi ${SMILE}`, fontWeight: 'bold', fill: '#ff0000' },
      { fallback: { font: fallbackFont(), synthetic: { bold: true, italic: false } } },
    );
    const [own, fallback] = pathElements(svg);

    expect(own.attributes).not.toContain('stroke');
    expect(fallback.attributes).toContain('stroke="#ff0000"');
  });

  it('tells how the fallback fakes bold from a whole grapheme it draws, not the part the item font has', () => {
    // The item font has a real bold, which is wider: measured alone, the hand
    // would come out wider in bold and look like Firefox's smeared bold.
    const syntheticBoldAdvance = vi.fn((_item: TextCanvasItem, sample: string) => (sample === POINTING_UP ? 0.29 : 0));
    const svg = exportText(
      { ...left, text: `${POINTING_UP}${MEDIUM_SKIN}`, fontWeight: 'bold', fill: '#ff0000' },
      { fallback: { font: fallbackFont(), synthetic: { bold: true, italic: false } } },
      { ...fakeMeasurer, syntheticBoldAdvance },
    );

    expect(syntheticBoldAdvance).toHaveBeenCalledWith(expect.anything(), `${POINTING_UP}${MEDIUM_SKIN}`);
    const [fallback] = pathElements(svg);
    expect(fallback.boxes).toEqual([
      [0, 20],
      [10, 20],
    ]);
    expect(fallback.attributes).toContain('stroke="#ff0000"');
  });

  it('leans the fallback glyphs alone when only the fallback lacks an italic face', () => {
    const ownCalls: GlyphCall[] = [];
    const fallbackCalls: GlyphCall[] = [];
    exportText(
      { ...left, text: `Hi ${SMILE}`, fontStyle: 'italic' },
      { own: ownFont(ownCalls), fallback: { font: fallbackFont(fallbackCalls), synthetic: { bold: false, italic: true } } },
    );

    expect(ownCalls.every((call) => !call.style?.slant)).toBe(true);
    expect(fallbackCalls.length).toBeGreaterThan(0);
    expect(fallbackCalls.every((call) => (call.style?.slant ?? 0) > 0)).toBe(true);
  });

  it('gives each faked bold its own mask where a see-through gradient needs one', () => {
    const svg = exportText(
      {
        ...left,
        text: `Hi ${SMILE}`,
        fontWeight: 'bold',
        gradientEnabled: true,
        fill: '#ff000080',
        secondaryFill: '#0000ff',
      },
      { synthetic: { bold: true, italic: false }, fallback: { font: fallbackFont(), synthetic: { bold: true, italic: false } } },
    );

    const masks = [...svg.matchAll(/<mask id="([^"]+)"/g)].map((match) => match[1]);
    expect(masks).toHaveLength(2);
    expect(masks[0]).toMatch(/^bold-\d+$/);
    expect(masks[1]).toBe(`${masks[0]}-fallback`);
    expect(svg).toContain(`mask="url(#${masks[0]})"`);
    expect(svg).toContain(`mask="url(#${masks[1]})"`);
  });

  it('asks the fallback about each grapheme on its own when the text is letter spaced', () => {
    const asked: string[] = [];
    exportText(
      { ...left, text: `${SMILE}${MAN}${ZWJ}${WOMAN}`, letterSpacing: 4 },
      { fallback: { font: fallbackFont([], asked) } },
    );

    expect(asked).toEqual([SMILE, `${MAN}${ZWJ}${WOMAN}`]);
  });
});
