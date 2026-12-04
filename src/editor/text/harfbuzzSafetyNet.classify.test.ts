// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';

import { classifyExport, type DrawnGlyph, type ExportGlyphs, exportGlyphsFor } from '../../test/harfbuzzSafetyNet';
import { type HarfBuzz, loadShaper } from './shaper';

const cp = (...codes: number[]) => String.fromCodePoint(...codes);
const ANGSTROM = `A${cp(0x30a)}ngstro${cp(0x308)}m`;
const SOFT_HYPHEN = cp(0xad);
const THIN_SPACE = cp(0x2009);

let hb: HarfBuzz;
beforeAll(async () => {
  hb = await loadShaper();
});

/** `glyphs` with HarfBuzz's side changed by `plant`, applied to the glyph drawn for character `char`. */
function planted(glyphs: ExportGlyphs, char: number, plant: (glyph: DrawnGlyph) => DrawnGlyph | null): ExportGlyphs {
  let done = false;
  const after = glyphs.after.flatMap((glyph) => {
    if (done || glyph.char !== char) return [glyph];
    done = true;
    const changed = plant(glyph);
    return changed ? [changed] : [];
  });
  expect(done).toBe(true);
  return { ...glyphs, after };
}

// The five changes the planning session's checker planted, which the first
// classifier filed under declared classes: each must come out undeclared.
describe('the safety net classifier', () => {
  it('does not take an l moved 0.2 em for a mark at its anchor', () => {
    const glyphs = exportGlyphsFor(hb, 'Barlow-Regular.ttf', 'Hello world');
    expect(classifyExport(planted(glyphs, 2, (glyph) => ({ ...glyph, x: glyph.x + 0.2 })))).toBe('UNDECLARED');
  });

  it('does not take an n swapped for an h for composed accents', () => {
    const glyphs = exportGlyphsFor(hb, 'AKONY.ttf', ANGSTROM);
    expect(classifyExport(glyphs)).toBe('composed accents');
    const h = glyphs.ownGlyph('h');
    expect(classifyExport(planted(glyphs, 2, (glyph) => ({ ...glyph, glyph: h })))).toBe('UNDECLARED');
  });

  it('does not take a dropped m for a mark the font lacks', () => {
    const glyphs = exportGlyphsFor(hb, 'Lexa.otf', ANGSTROM);
    expect(classifyExport(glyphs)).toBe('composed accents');
    expect(classifyExport(planted(glyphs, 9, () => null))).toBe('UNDECLARED');
  });

  it('does not take a moved glyph in f, soft hyphen, i for no ink', () => {
    const glyphs = exportGlyphsFor(hb, 'Albertus MT Std Regular.otf', `f${SOFT_HYPHEN}i`);
    expect(classifyExport(glyphs)).toBe('no ink');
    expect(classifyExport(planted(glyphs, 0, (glyph) => ({ ...glyph, x: glyph.x + 0.1 })))).toBe('UNDECLARED');
  });

  it('does not take a 0.3 em vertical move in a, thin space, b for no ink', () => {
    const glyphs = exportGlyphsFor(hb, 'AROW.otf', `a${THIN_SPACE}b`);
    expect(classifyExport(glyphs)).toBe('no ink');
    expect(classifyExport(planted(glyphs, 2, (glyph) => ({ ...glyph, y: glyph.y + 0.3 })))).toBe('UNDECLARED');
  });

  it('files a mark moved to its anchor, and a ligature before a mark the font lacks', () => {
    expect(classifyExport(exportGlyphsFor(hb, 'RubikVinyl-Regular.ttf', `x${cp(0x301)}`))).toBe(
      'marks now at their anchors',
    );
    expect(classifyExport(exportGlyphsFor(hb, 'DecolmaxRegular-nAZz4.ttf', `fi${cp(0x301)}`))).toBe(
      'a mark the font lacks',
    );
  });
});
