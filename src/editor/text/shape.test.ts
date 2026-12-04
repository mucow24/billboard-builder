// @vitest-environment node
import * as opentype from 'opentype.js';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { loadBundledFontBytes } from '../../test/bundledFonts';
import { parseOutlineFont } from './glyphOutline';
import { chainsGlyphs, createShapingFont, SHAPING_FEATURES, scriptsOf, shapeText, type ShapingFont } from './shape';
import { type HarfBuzz, loadShaper } from './shaper';
import { lineSubstitutions } from './svgTextGlyphs';

/** Characters by code point, so that invisible and combining ones can be read. */
const cp = (...codes: number[]) => String.fromCodePoint(...codes);

let hb: HarfBuzz;
const fonts = new Map<string, ShapingFont>();
const reference = new Map<string, opentype.Font>();

beforeAll(async () => {
  hb = await loadShaper();
});

function shaping(file: string): ShapingFont {
  let font = fonts.get(file);
  if (!font) {
    font = createShapingFont(hb, loadBundledFontBytes(file));
    fonts.set(file, font);
  }
  return font;
}

function parsed(file: string): opentype.Font {
  let font = reference.get(file);
  if (!font) {
    font = opentype.parse(loadBundledFontBytes(file));
    reference.set(file, font);
  }
  return font;
}

const glyphOf = (file: string, ch: string) => parsed(file).charToGlyphIndex(ch);

/** The middle of a glyph's ink, in em, right of its origin. */
function inkMiddle(font: ShapingFont, glyph: number): number {
  const extents = font.font.glyphExtents(glyph)!;
  return (extents.xBearing + extents.width / 2) / font.unitsPerEm;
}

describe('shapeText', () => {
  it('draws a ligature at its first character and nothing at the others', () => {
    const file = 'Albertus MT Std Regular.otf';
    const shaped = shapeText(shaping(file), 'office', 'en-US');
    expect(shaped).not.toBeNull();
    expect(shaped!.map((entry) => entry?.length ?? null)).toEqual([null, null, 1, 0, null, null]);
    expect(shaped![2]).toEqual([{ glyph: glyphOf(file, String.fromCodePoint(0xfb01)), x: 0, y: 0 }]);
  });

  it('returns null for text that keeps its own glyphs', () => {
    expect(shapeText(shaping('Albertus MT Std Regular.otf'), 'Hamburg', 'en-US')).toBeNull();
    expect(shapeText(shaping('Barlow-Regular.ttf'), '', 'en-US')).toBeNull();
  });

  // CalSans's rules put f and the next letter in one cluster without changing
  // either: each stays at its own measured position.
  it('leaves glyphs that are just the characters own to the characters', () => {
    expect(shapeText(shaping('CalSans-Regular.ttf'), 'fi', 'en-US')).toBeNull();
  });

  // Condition A: positions between characters come from the canvas, never from
  // HarfBuzz, whose reduced build ignores legacy kern tables the browser applies.
  it('never places one character after another by HarfBuzz advances (legacy kern in Aldrich)', () => {
    const file = 'Aldrich-Regular.ttf';
    const font = parsed(file);
    const [a, v] = [font.charToGlyph('A'), font.charToGlyph('V')];
    expect(font.getKerningValue(a, v)).not.toBe(0);
    const buffer = new hb.Buffer();
    buffer.addText('AV');
    buffer.guessSegmentProperties();
    hb.shape(shaping(file).font, buffer);
    // HarfBuzz does not kern the pair...
    expect(buffer.getGlyphPositions()[0].xAdvance).toBe(a.advanceWidth);
    // ...and the shaper says nothing about it: both are placed where the canvas measures them.
    expect(shapeText(shaping(file), 'AV', 'en-US')).toBeNull();
  });

  // Condition B: a mark with no precomposed form ends at its anchor, not one advance on.
  it('places a mark at its anchor on the base', () => {
    const file = 'RubikVinyl-Regular.ttf';
    const font = shaping(file);
    const shaped = shapeText(font, `x${cp(0x301)}`, 'en-US');
    expect(shaped![1]).toEqual([]);
    const [base, mark] = shaped![0]!;
    expect(base).toEqual({ glyph: glyphOf(file, 'x'), x: 0, y: 0 });
    expect(mark.glyph).toBe(glyphOf(file, `${cp(0x301)}`));
    const advance = parsed(file).charToGlyph('x').advanceWidth! / font.unitsPerEm;
    expect(mark.x).not.toBeCloseTo(advance, 3);
    // Its ink sits over the base's.
    expect(Math.abs(mark.x + inkMiddle(font, mark.glyph) - inkMiddle(font, base.glyph))).toBeLessThan(0.1);
  });

  it('decomposes a letter the font lacks into a base and a mark it has, the mark at its anchor (t-cedilla)', () => {
    const file = 'InstrumentSerif-Regular.ttf';
    const font = shaping(file);
    expect(parsed(file).hasChar(`${cp(0x163)}`)).toBe(false);
    const [base, mark] = shapeText(font, `${cp(0x163)}`, 'en-US')![0]!;
    expect(base.glyph).toBe(glyphOf(file, 't'));
    expect(mark.glyph).toBe(glyphOf(file, `${cp(0x327)}`));
    expect(Math.abs(mark.x + inkMiddle(font, mark.glyph) - inkMiddle(font, base.glyph))).toBeLessThan(0.1);
  });

  it("composes a base and its mark into the font's precomposed glyph", () => {
    const file = 'Barlow-Regular.ttf';
    expect(shapeText(shaping(file), `e${cp(0x301)}`, 'en-US')).toEqual([[{ glyph: glyphOf(file, `${cp(0xe9)}`), x: 0, y: 0 }], []]);
  });

  // The author's condition 2: what HarfBuzz puts in place of a character that leaves no ink is never drawn.
  it('draws nothing for default ignorables, also inside a ligature', () => {
    const plain = shapeText(shaping('AROW.otf'), `f${cp(0x200d)}i`, 'en-US');
    expect(plain).toEqual([null, [], null]);
    const file = 'Albertus MT Std Regular.otf';
    expect(shapeText(shaping(file), `f${cp(0x200d)}i`, 'en-US')).toEqual([
      [{ glyph: glyphOf(file, String.fromCodePoint(0xfb01)), x: 0, y: 0 }],
      [],
      [],
    ]);
  });

  it('draws nothing for a space the font lacks, where HarfBuzz would draw its space', () => {
    expect(parsed('AKONY.ttf').hasChar(`${cp(0x2009)}`)).toBe(false);
    expect(shapeText(shaping('AKONY.ttf'), `a${cp(0x2009)}b`, 'en-US')).toEqual([null, [], null]);
  });

  it('leaves characters the font lacks to the font that draws them', () => {
    const file = 'Albertus MT Std Regular.otf';
    const shaped = shapeText(shaping(file), `fi${cp(0x2603)}fi`, 'en-US');
    expect(shaped![2]).toBeNull();
    expect(shaped![3]).toEqual([{ glyph: glyphOf(file, String.fromCodePoint(0xfb01)), x: 0, y: 0 }]);
  });

  // Condition D: what fillText is given.
  it('shapes ASCII whitespace as the space fillText turns it into', () => {
    const font = shaping('Albertus MT Std Regular.otf');
    expect(shapeText(font, 'fi\tfi\nfi', 'en-US')).toEqual(shapeText(font, 'fi fi fi', 'en-US'));
  });

  it('shapes a line tabulation and a form feed as the space the canvas draws there', () => {
    // Libre Barcode 128 Text turns every space into its barcode space, so a
    // character shaped as anything else is told apart from one shaped as a space.
    const font = shaping('LibreBarcode-128-Text-Regular.ttf');
    const space = shapeText(font, 'a b');
    expect(space).not.toBeNull();
    for (const code of [0x09, 0x0b, 0x0c]) {
      expect(shapeText(font, `a${cp(code)}b`), code.toString(16)).toEqual(space);
    }
  });

  it('shapes in the language it is given', () => {
    const font = shaping('PoiretOne-Regular.ttf');
    const english = shapeText(font, `${cp(0x431)}${cp(0x433)}${cp(0x434)}${cp(0x43f)}${cp(0x442)}`, 'en-US');
    const serbian = shapeText(font, `${cp(0x431)}${cp(0x433)}${cp(0x434)}${cp(0x43f)}${cp(0x442)}`, 'sr');
    expect(serbian).not.toEqual(english);
  });

  // Condition D: random alternates are off. No bundled font has `rand`, so the
  // test makes one: a, with alternates b and c.
  it('never applies random alternates (rand)', () => {
    const path = new opentype.Path();
    path.moveTo(0, 0);
    path.lineTo(500, 0);
    path.lineTo(500, 500);
    path.close();
    const glyph = (name: string, unicode?: number) =>
      new opentype.Glyph({ name, unicode, advanceWidth: 600, path });
    const font = new opentype.Font({
      familyName: 'Rand',
      styleName: 'Regular',
      unitsPerEm: 1000,
      ascender: 800,
      descender: -200,
      glyphs: [glyph('.notdef'), glyph('a', 0x61), glyph('b', 0x62), glyph('c', 0x63)],
    });
    // opentype.js writes alternates; its types do not list the method.
    (font.substitution as unknown as { addAlternate(feature: string, sub: { sub: number; by: number[] }): void }).addAlternate(
      'rand',
      { sub: 1, by: [2, 3] },
    );
    const shapingFont = createShapingFont(hb, font.toArrayBuffer());
    // HarfBuzz on its own picks an alternate...
    const buffer = new hb.Buffer();
    buffer.addText('a');
    buffer.guessSegmentProperties();
    hb.shape(shapingFont.font, buffer);
    expect(buffer.getGlyphInfos()[0].codepoint).not.toBe(1);
    // ...with the pinned features it keeps a.
    expect(SHAPING_FEATURES).toContainEqual(['rand', 0]);
    expect(shapeText(shapingFont, 'a', 'en-US')).toBeNull();
  });

  // Condition E: runs of one script and direction.
  it('shapes Latin around a right-to-left run as Latin', () => {
    const file = 'Albertus MT Std Regular.otf';
    const shaped = shapeText(shaping(file), `fi ${cp(0x5d0)}${cp(0x5d1)} fi 12`, 'en-US');
    const fi = [{ glyph: glyphOf(file, String.fromCodePoint(0xfb01)), x: 0, y: 0 }];
    expect(shaped![0]).toEqual(fi);
    expect(shaped![6]).toEqual(fi);
  });

  it('gives Devanagari its conjuncts', () => {
    const shaped = shapeText(shaping('GajrajOne-Regular.ttf'), `${cp(0x928)}${cp(0x92e)}${cp(0x938)}${cp(0x94d)}${cp(0x924)}${cp(0x947)}`, 'en-US');
    // sa + virama + ta is one glyph.
    expect(shaped![2]).toHaveLength(1);
    expect(shaped![3]).toEqual([]);
  });
});

describe('chainsGlyphs', () => {
  /** A GPOS table with one lookup of `type`; for an Extension lookup (9), wrapping `wrapped`. */
  function gposWith(type: number, wrapped = 0): Uint8Array {
    const words = [
      // Version 1.0, no scripts or features, the lookup list at 10.
      1, 0, 0, 0, 10,
      // The lookup list: one lookup, 4 bytes on.
      1, 4,
      // The lookup: its type, no flags, one subtable 8 bytes on.
      type, 0, 1, 8,
      // The subtable: format 1, the type an Extension wraps, a 32-bit offset.
      1, wrapped, 0, 0,
    ];
    const bytes = new Uint8Array(words.length * 2);
    words.forEach((word, index) => new DataView(bytes.buffer).setUint16(index * 2, word));
    return bytes;
  }

  it('finds cursive attachment, also inside an Extension lookup', () => {
    expect(chainsGlyphs(gposWith(3))).toBe(true);
    expect(chainsGlyphs(gposWith(9, 3))).toBe(true);
    expect(chainsGlyphs(gposWith(9, 2))).toBe(false);
    expect(chainsGlyphs(gposWith(4))).toBe(false);
    expect(chainsGlyphs(undefined)).toBe(false);
    expect(chainsGlyphs(gposWith(9, 3).slice(0, 20))).toBe(false);
  });

  it('finds it in Linefont, and not in Barlow', () => {
    expect(shaping('Linefont-Regular.ttf').chainsGlyphs).toBe(true);
    expect(shaping('Barlow-Regular.ttf').chainsGlyphs).toBe(false);
  });
});

describe('scriptsOf', () => {
  // As Chromium's script runs pair them: the closing bracket goes with its opening one.
  it('gives a closing bracket the script of the bracket it closes', () => {
    const chars = [...`abc (${cp(0x433, 0x434, 0x435)}) xyz`];
    const scripts = scriptsOf(chars);
    expect(scripts[4]).toBe(scripts[0]);
    expect(scripts[5]).not.toBe(scripts[0]);
    expect(scripts[8]).toBe(scripts[0]);
    expect(scripts[10]).toBe(scripts[0]);
  });

  it('puts digits, spaces and marks in the run of the letter before them, or of the first letter', () => {
    const scripts = scriptsOf([...`12 ab ${cp(0x5d0)}${cp(0x5d1)} 34`]);
    expect(new Set(scripts.slice(0, 5)).size).toBe(1);
    expect(scripts[6]).toBe(scripts[7]);
    expect(scripts[6]).not.toBe(scripts[3]);
    expect(new Set(scripts.slice(6)).size).toBe(1);
  });
});

describe('the substitutions of a font read with HarfBuzz', () => {
  const outlineFont = (file: string) =>
    parseOutlineFont(loadBundledFontBytes(file), () => createShapingFont(hb, loadBundledFontBytes(file)))!;

  // Condition C: Linefont chains its glyphs with cursive attachment, which the
  // exporter cannot follow; it keeps today's rule of no substitutions.
  it('are none for a font that chains its glyphs, though HarfBuzz would substitute', () => {
    expect(shapeText(shaping('Linefont-Regular.ttf'), '1234', 'en-US')).not.toBeNull();
    expect(outlineFont('Linefont-Regular.ttf').substitutions('1234')).toBeNull();
  });

  // Item a of round 2: the canvas Pixi draws on takes no language, so neither does the export.
  it("take no language's rules, whatever the browser's language", () => {
    const cyrillic = cp(0x431, 0x433, 0x434, 0x43f, 0x442);
    vi.stubGlobal('navigator', { language: 'sr' });
    try {
      expect(shapeText(shaping('PoiretOne-Regular.ttf'), cyrillic, 'sr')).not.toBeNull();
      expect(outlineFont('PoiretOne-Regular.ttf').substitutions(cyrillic)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // Condition E: with letter spacing the canvas draws each grapheme alone.
  it('join no letters across graphemes when the line has letter spacing', () => {
    const font = outlineFont('Albertus MT Std Regular.otf');
    expect(lineSubstitutions(font, 'office', 0)).not.toBeNull();
    expect(lineSubstitutions(font, 'office', 2)).toBeNull();
  });
});
