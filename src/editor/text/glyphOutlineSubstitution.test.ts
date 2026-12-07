// @vitest-environment node
import * as opentype from 'opentype.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadBundledFontBytes } from '../../test/bundledFonts';
import { shapedBundledFont } from '../../test/shapedBundledFont';
import { parseOutlineFont } from './glyphOutline';
import { loadShaper } from './shaper';

const ALBERTUS = 'Albertus MT Std Regular.otf';
/** U+FB01, the fi ligature as a character of its own: Albertus maps it to its f_i glyph. */
const FI_CHARACTER = String.fromCodePoint(0xfb01);

describe('parseOutlineFont: substituted glyphs, from HarfBuzz', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports the fi ligature of a line, at its character, and null for untouched characters', async () => {
    const font = await shapedBundledFont(ALBERTUS);
    const reference = opentype.parse(loadBundledFontBytes(ALBERTUS));
    const ligature = reference.charToGlyph(FI_CHARACTER);

    const shaped = font.substitutions('office');
    expect(shaped).toHaveLength(6);
    // o f fi(-) c e: only the second f and the i are touched
    expect(shaped!.map((entry) => entry?.length ?? null)).toEqual([null, null, 1, 0, null, null]);
    expect(shaped![2]![0].glyph).toBe(ligature.index);
    expect(shaped![2]![0]).toMatchObject({ x: 0, y: 0 });
  });

  it('leaves a soft hyphen or a joiner inside a ligature out of its glyphs', async () => {
    const font = await shapedBundledFont(ALBERTUS);
    const reference = opentype.parse(loadBundledFontBytes(ALBERTUS));
    const ligature = reference.charToGlyph(FI_CHARACTER).index;
    const softHyphen = reference.charToGlyphIndex(String.fromCodePoint(0xad));
    // The font's soft hyphen has ink: the ligature used to carry it along ([f_i, uni00AD]).
    expect(font.glyphPath(softHyphen, 100, 0, 80)).toMatch(/M/);
    for (const between of [0xad, 0x200d]) {
      const shaped = font.substitutions(`f${String.fromCodePoint(between)}i`);
      expect(shaped!.map((entry) => entry?.map(({ glyph }) => glyph) ?? null)).toEqual([[ligature], [], []]);
    }
  });

  it('returns null for text without a substitution', async () => {
    const font = await shapedBundledFont(ALBERTUS);
    expect(font.substitutions('Hamburg')).toBeNull();
    expect(font.substitutions('f')).toBeNull();
    expect(font.substitutions('i')).toBeNull();
  });

  it('returns null for every text in a font without substitution rules', async () => {
    const font = await shapedBundledFont('Azonix.otf');
    expect(font.substitutions('office fluff')).toBeNull();
  });

  it('outlines a substituted glyph by its index, a different shape from the letters it replaces', async () => {
    const font = await shapedBundledFont(ALBERTUS);
    const ligature = font.substitutions('fi')![0]![0].glyph;

    const outline = font.glyphPath(ligature, 100, 12, 80);
    expect(outline).toBeTruthy();
    expect(outline).not.toBe(font.glyphPath('f', 100, 12, 80));
    // Albertus also maps the character U+FB01 to this glyph: the same outline either way.
    expect(outline).toBe(font.glyphPath(FI_CHARACTER, 100, 12, 80));
  });

  it('returns null for a glyph index the font does not have', async () => {
    const font = await shapedBundledFont(ALBERTUS);
    expect(font.glyphPath(60000, 100, 0, 80)).toBeNull();
  });

  it('still outlines a character as before', async () => {
    const font = await shapedBundledFont(ALBERTUS);
    const reference = opentype.parse(loadBundledFontBytes(ALBERTUS));
    expect(font.glyphPath('f', 100, 12, 80)).toBe(font.glyphPath(reference.charToGlyphIndex('f'), 100, 12, 80));
  });

  it("does not use the rules the font has for the browser's language, as the canvas does not", async () => {
    // Barlow keeps f and i apart in Turkish; the canvas draws in no language.
    vi.stubGlobal('navigator', { language: 'tr-TR' });
    const font = await shapedBundledFont('Barlow-Regular.ttf');
    expect(font.substitutions('fi')!.map((entry) => entry?.length ?? null)).toEqual([1, 0]);
  });

  it('substitutes nothing in a font read for its contours only', async () => {
    const font = parseOutlineFont(await loadShaper(), loadBundledFontBytes(ALBERTUS), { substitutions: false })!;
    expect(font.substitutions('office')).toBeNull();
    expect(font.glyphPath('f', 100, 12, 80)).toBeTruthy();
  });
});
