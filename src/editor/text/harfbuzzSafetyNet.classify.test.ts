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

/** `glyphs` with the port drawing character `char`'s own glyph at its pen, as it did before PR 6b. */
function withOwnGlyph(glyphs: ExportGlyphs, char: number): ExportGlyphs {
  const glyph = glyphs.ownGlyph(Array.from(glyphs.text)[char]);
  return { ...glyphs, before: [...glyphs.before, { glyph, char, x: glyphs.pens[char], y: 0 }] };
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

  // The soft hyphen's hyphen is put back on the port's side by hand: since PR
  // 6b the port no longer draws it, so without it the two exports would not
  // differ, and this test could no longer show that a planted move in a
  // no-ink case comes out UNDECLARED.
  it('does not take a moved glyph in f, soft hyphen, i for no ink', () => {
    const glyphs = withOwnGlyph(exportGlyphsFor(hb, 'Albertus MT Std Regular.otf', `f${SOFT_HYPHEN}i`), 1);
    expect(classifyExport(glyphs)).toBe('no ink');
    expect(classifyExport(planted(glyphs, 0, (glyph) => ({ ...glyph, x: glyph.x + 0.1 })))).toBe('UNDECLARED');
  });

  // The missing-glyph box for the thin space is put back on the port's side by
  // hand: since PR 6b the port no longer draws it, so without it the two
  // exports would not differ, and this test could no longer show that a
  // planted move in a no-ink case comes out UNDECLARED.
  it('does not take a 0.3 em vertical move in a, thin space, b for no ink', () => {
    const glyphs = withOwnGlyph(exportGlyphsFor(hb, 'AROW.otf', `a${THIN_SPACE}b`), 1);
    expect(classifyExport(glyphs)).toBe('no ink');
    expect(classifyExport(planted(glyphs, 2, (glyph) => ({ ...glyph, y: glyph.y + 0.3 })))).toBe('UNDECLARED');
  });

  // PR 6b: a tab is drawn as the font's space on both paths, so where the font's
  // GSUB leaves the space alone there is nothing to classify. (Where it
  // substitutes the space, as Libre Barcode 128 Text does, see the tab class.)
  it('finds no difference at a tab where the font leaves the space alone', () => {
    const glyphs = exportGlyphsFor(hb, 'Jersey-10-Charted-Regular.ttf', `x${cp(0x09)}y`);
    expect(glyphs.after).toEqual(glyphs.before);
    expect(glyphs.after.find(({ char }) => char === 1)?.glyph).toBe(glyphs.ownGlyph(' '));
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

// Round 2's rules: inside a grapheme with a combining mark, HarfBuzz's side is
// checked against the font (its cmap, at the measured place), whatever the
// port drew there; everything else must match exactly.
describe('the safety net classifier, composed accents', () => {
  const E_ACUTE = `e${cp(0x301)}`;

  it("files the port's dotless i and accent, drawn as the precomposed letter", () => {
    expect(classifyExport(exportGlyphsFor(hb, 'Barlow-Regular.ttf', `fi${cp(0x301)}`))).toBe('composed accents');
  });

  it('files a box for a missing mark, gone where the precomposed glyph is the base glyph', () => {
    expect(classifyExport(exportGlyphsFor(hb, 'AROW.otf', E_ACUTE))).toBe('composed accents');
  });

  it('does not take the precomposed glyph moved off the base', () => {
    const glyphs = exportGlyphsFor(hb, 'Barlow-Regular.ttf', E_ACUTE);
    expect(classifyExport(glyphs)).toBe('composed accents');
    expect(classifyExport(planted(glyphs, 0, (glyph) => ({ ...glyph, x: glyph.x + 0.05 })))).toBe('UNDECLARED');
  });

  it('does not take a wrong precomposed glyph', () => {
    const glyphs = exportGlyphsFor(hb, 'Barlow-Regular.ttf', E_ACUTE);
    expect(classifyExport(planted(glyphs, 0, (glyph) => ({ ...glyph, glyph: glyph.glyph + 1 })))).toBe('UNDECLARED');
  });

  it('does not take a changed glyph outside the composing grapheme', () => {
    const glyphs = exportGlyphsFor(hb, 'Barlow-Regular.ttf', `ab ${E_ACUTE}`);
    expect(classifyExport(glyphs)).toBe('composed accents');
    const b = glyphs.ownGlyph('b');
    expect(classifyExport(planted(glyphs, 0, (glyph) => ({ ...glyph, glyph: b })))).toBe('UNDECLARED');
  });

  it('does not take a letter the font has drawn from its parts', () => {
    const file = 'InstrumentSerif-Regular.ttf';
    const s = cp(0x15f);
    const glyphs = exportGlyphsFor(hb, file, s);
    expect(glyphs.ownGlyph(s)).not.toBe(0);
    const parts = [glyphs.ownGlyph('s'), glyphs.ownGlyph(cp(0x327))];
    expect(parts).not.toContain(0);
    const decomposed = {
      ...glyphs,
      after: [
        { glyph: parts[0], char: 0, x: glyphs.pens[0], y: 0 },
        { glyph: parts[1], char: 0, x: glyphs.pens[0] + 0.2, y: 0 },
      ],
    };
    expect(classifyExport(decomposed)).toBe('UNDECLARED');
  });

  it("files the port's fi ligature undone by an accent on the i, and not a wrong glyph at the f", () => {
    const glyphs = exportGlyphsFor(hb, 'Albertus MT Std Regular.otf', `fi${cp(0x301)}`);
    expect(classifyExport(glyphs)).toBe('a ligature undone by an accent');
    const i = glyphs.ownGlyph('i');
    expect(classifyExport(planted(glyphs, 0, (glyph) => ({ ...glyph, glyph: i })))).toBe('UNDECLARED');
  });

  it('files a letter decomposed in an export that also differs by language, each change by one of the two', () => {
    const glyphs = exportGlyphsFor(hb, 'InstrumentSerif-Regular.ttf', `${cp(0x15f)} ${cp(0x163)}`, 0, 'ro');
    expect(classifyExport(glyphs)).toBe('composed accents');
  });
});

// Round 2: CalSans grouped f and i at the f, placed one advance on; HarfBuzz
// draws each at its own measured place and nothing for the invisible joiner.
describe('the safety net classifier, own glyphs back at their own characters', () => {
  const text = `f${cp(0x200d)}i`;

  it('files them', () => {
    expect(classifyExport(exportGlyphsFor(hb, 'CalSans-Regular.ttf', text))).toBe(
      'own glyphs back at their own characters',
    );
  });

  it('does not take the i anywhere but its own place', () => {
    const glyphs = exportGlyphsFor(hb, 'CalSans-Regular.ttf', text);
    expect(classifyExport(planted(glyphs, 2, (glyph) => ({ ...glyph, x: glyph.x + 0.05 })))).toBe('UNDECLARED');
  });

  it('does not take a glyph drawn for the invisible character', () => {
    const glyphs = exportGlyphsFor(hb, 'CalSans-Regular.ttf', text);
    const drawn = { ...glyphs, after: [...glyphs.after, { glyph: glyphs.ownGlyph('i'), char: 1, x: glyphs.pens[1], y: 0 }] };
    expect(classifyExport(drawn)).toBe('UNDECLARED');
  });
});
