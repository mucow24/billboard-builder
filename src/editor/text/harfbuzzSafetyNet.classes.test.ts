// @vitest-environment node
import * as opentype from 'opentype.js';
import { beforeAll, describe, expect, it } from 'vitest';

import { loadBundledFontBytes } from '../../test/bundledFonts';
import { classifyExport, type DrawnGlyph, type ExportGlyphs, exportGlyphsFor } from '../../test/harfbuzzSafetyNet';
import { type HarfBuzz, loadShaper } from './shaper';

const cp = (...codes: number[]) => String.fromCodePoint(...codes);
const TAB = cp(0x09);
const LIBRE = 'LibreBarcode-128-Text-Regular.ttf';
const RUBIK = 'RubikVinyl-Regular.ttf';
const ZEN = 'ZenTokyoZoo-Regular.ttf';
/** s-cedilla, t-cedilla, S-cedilla, T-cedilla, with spaces: the corpus's Romanian string. */
const CEDILLAS = `${cp(0x15f)} ${cp(0x163)} ${cp(0x15e)} ${cp(0x162)}`;
const CEDILLA = cp(0x327);

let hb: HarfBuzz;
beforeAll(async () => {
  hb = await loadShaper();
});

/** `glyphs` with HarfBuzz's `nth` glyph at character `char` changed by `plant` (removed where it gives null). */
function planted(
  glyphs: ExportGlyphs,
  char: number,
  plant: (glyph: DrawnGlyph) => DrawnGlyph | DrawnGlyph[] | null,
  nth = 0,
): ExportGlyphs {
  let seen = 0;
  let done = false;
  const after = glyphs.after.flatMap((glyph) => {
    if (glyph.char !== char || seen++ !== nth) return [glyph];
    done = true;
    return plant(glyph) ?? [];
  });
  expect(done).toBe(true);
  return { ...glyphs, after };
}

const glyphAt = (list: DrawnGlyph[], char: number, nth = 0) => list.filter((glyph) => glyph.char === char)[nth];

describe('a tab shaped as the space the canvas draws', () => {
  const tabbed = (text = `a${TAB}b`, letterSpacing = 0, language?: string) =>
    exportGlyphsFor(hb, LIBRE, text, letterSpacing, language);

  it.each([0, 3])('files Libre Barcode 128 Text a, tab, b at letter spacing %d, judged against the font', (spacing) => {
    const glyphs = tabbed(`a${TAB}b`, spacing);
    expect(classifyExport(glyphs)).toBe('a tab shaped as the space the canvas draws');
    expect(glyphs.ownGlyph(TAB)).toBe(0);
    expect(glyphAt(glyphs.before, 1).glyph).toBe(glyphs.ownGlyph(' '));
    const space = exportGlyphsFor(hb, LIBRE, 'a b', spacing);
    expect(glyphAt(glyphs.after, 1).glyph).toBe(glyphAt(space.before, 1).glyph);
    expect(glyphAt(glyphs.after, 1).glyph).not.toBe(glyphs.ownGlyph(' '));
  });

  it("draws at the tab the image of the space under the font's one calt substitution", () => {
    const font = opentype.parse(loadBundledFontBytes(LIBRE));
    expect(font.charToGlyphIndex(' ')).toBe(304);
    expect(font.charToGlyphIndex(TAB)).toBe(0);
    const gsub = font.tables.gsub as {
      scripts: { tag: string; script: { defaultLangSys: { featureIndexes: number[] } } }[];
      features: { tag: string; feature: { lookupListIndexes: number[] } }[];
      lookups: { lookupType: number; subtables: { substFormat: number; coverage: { glyphs: number[] }; deltaGlyphId: number }[] }[];
    };
    const dflt = gsub.scripts.find((script) => script.tag === 'DFLT')!.script.defaultLangSys;
    const calt = dflt.featureIndexes.map((index) => gsub.features[index]).find((feature) => feature.tag === 'calt')!;
    const lookup = gsub.lookups[calt.feature.lookupListIndexes[0]];
    expect(lookup.lookupType).toBe(1);
    expect(lookup.subtables[0]).toMatchObject({ substFormat: 1, coverage: { glyphs: [304] }, deltaGlyphId: 96 });
    expect(glyphAt(tabbed().after, 1).glyph).toBe(304 + 96);
  });

  it('does not take a wrong glyph, a moved glyph or a dropped glyph at the tab', () => {
    const glyphs = tabbed();
    const b = glyphs.ownGlyph('b');
    expect(classifyExport(planted(glyphs, 1, (glyph) => ({ ...glyph, glyph: b })))).toBe('UNDECLARED');
    expect(classifyExport(planted(glyphs, 1, (glyph) => ({ ...glyph, glyph: glyph.glyph + 1 })))).toBe('UNDECLARED');
    expect(classifyExport(planted(glyphs, 1, (glyph) => ({ ...glyph, x: glyph.x + 0.05 })))).toBe('UNDECLARED');
    expect(classifyExport(planted(glyphs, 1, (glyph) => ({ ...glyph, y: glyph.y + 0.3 })))).toBe('UNDECLARED');
    expect(classifyExport(planted(tabbed(`a${TAB}b`, 3), 1, (glyph) => ({ ...glyph, x: glyph.x + 0.03 })))).toBe('UNDECLARED');
    expect(classifyExport(planted(glyphs, 1, () => null))).toBe('UNDECLARED');
  });

  it('does not take a dropped glyph at a tab beside a real space (the no-ink hole)', () => {
    expect(classifyExport(planted(tabbed(`a ${TAB}b`), 2, () => null))).toBe('UNDECLARED');
  });

  it('does not take a change away from the tab, on either side', () => {
    const glyphs = tabbed();
    const b = glyphs.ownGlyph('b');
    expect(classifyExport(planted(glyphs, 0, (glyph) => ({ ...glyph, glyph: b })))).toBe('UNDECLARED');
    expect(classifyExport(planted(glyphs, 0, (glyph) => ({ ...glyph, x: glyph.x + 0.1 })))).toBe('UNDECLARED');
    // On the port's side: the class reads both sides.
    const extra = { ...glyphs, before: [...glyphs.before, { glyph: b, char: 0, x: glyphs.pens[0], y: 0 }] };
    expect(classifyExport(extra)).toBe('UNDECLARED');
    // A second change, away from the tab, on HarfBuzz's side.
    expect(classifyExport(planted(glyphs, 2, (glyph) => ({ ...glyph, glyph: glyphs.ownGlyph('a') })))).toBe('UNDECLARED');
  });

  it('files several tabs, and not one of them left as the plain space', () => {
    const glyphs = tabbed(`a${TAB}${TAB}b`);
    expect(classifyExport(glyphs)).toBe('a tab shaped as the space the canvas draws');
    expect(classifyExport(planted(glyphs, 2, (glyph) => ({ ...glyph, glyph: glyphs.ownGlyph(' ') })))).toBe('UNDECLARED');
  });

  it('does not take the same-looking change without a tab', () => {
    const glyphs = exportGlyphsFor(hb, LIBRE, 'a b');
    const before = glyphs.before.map((glyph) => (glyph.char === 1 ? { ...glyph, glyph: glyphs.ownGlyph(' ') } : glyph));
    expect(classifyExport({ ...glyphs, before })).toBe('UNDECLARED');
  });

  it('replaces the tab after the grapheme split, not in the text (a tab before a combining mark, letter spaced)', () => {
    const glyphs = tabbed(`a${TAB}${cp(0x301)} b`, 3);
    expect(classifyExport(glyphs)).toBe('a tab shaped as the space the canvas draws');
    expect(classifyExport(planted(glyphs, 4, (glyph) => ({ ...glyph, x: glyph.x - 0.03 })))).toBe('UNDECLARED');
  });

  it('is not chained with another class', () => {
    const hebrew = `${cp(0x5e9, 0x5dc, 0x5d5, 0x5dd)}${TAB}${cp(0x5d0)}`;
    expect(classifyExport(tabbed(hebrew, 0))).toBe('other scripts');
    expect(classifyExport(tabbed(hebrew, 3))).toBe('a tab shaped as the space the canvas draws');
  });

  it("builds the port's reference in the export's language", () => {
    expect(classifyExport(tabbed(`a${TAB}b`, 0, 'sr'))).toBe('a tab shaped as the space the canvas draws');
  });

  it("finds no difference in a font with a tab glyph of its own (Broke: tab 10, space 33)", () => {
    const glyphs = exportGlyphsFor(hb, 'Broke.otf', `a${TAB}b`);
    expect(glyphs.ownGlyph(TAB)).toBe(10);
    expect(glyphs.after).toEqual(glyphs.before);
    expect(glyphAt(glyphs.after, 1).glyph).toBe(33);
  });
});

describe('no ink, tightened', () => {
  it("does not take a dropped space glyph with ink (Jersey 10 Charted's)", () => {
    const glyphs = exportGlyphsFor(hb, 'Jersey-10-Charted-Regular.ttf', 'x y');
    expect(glyphAt(glyphs.after, 1).glyph).toBe(256);
    expect(classifyExport(planted(glyphs, 1, () => null))).toBe('UNDECLARED');
  });
});

describe('composed accents: the capital cedilla', () => {
  const romanian = (file: string, spacing = 0) => exportGlyphsFor(hb, file, CEDILLAS, spacing, 'ro');

  it.each([
    [RUBIK, 0],
    [RUBIK, 3],
    [ZEN, 0],
    [ZEN, 3],
  ])('files %s s, t, S, T with cedilla in ro at letter spacing %d', (file, spacing) => {
    expect(classifyExport(romanian(file, spacing))).toBe('composed accents');
  });

  it('rests on the fonts: no T-cedilla, the capital variant after T, the plain mark after t', () => {
    const rubik = romanian(RUBIK);
    expect(rubik.ownGlyph(cp(0x162))).toBe(0);
    expect(rubik.ownGlyph(CEDILLA)).toBe(741);
    expect(glyphAt(rubik.after, 6, 1).glyph).toBe(758);
    expect(glyphAt(rubik.after, 2, 1).glyph).toBe(741);
    const zen = romanian(ZEN);
    expect(zen.ownGlyph(CEDILLA)).toBe(180);
    expect(glyphAt(zen.after, 6, 1).glyph).toBe(181);
    expect(glyphAt(zen.after, 2, 1).glyph).toBe(180);
  });

  it('does not take the variant on a lowercase base, or the plain mark or a neighbour on a capital', () => {
    const withMark = (glyphs: ExportGlyphs, char: number, glyph: number) =>
      classifyExport(planted(glyphs, char, (drawn) => ({ ...drawn, glyph }), 1));
    expect(withMark(romanian(ZEN), 2, 181)).toBe('UNDECLARED');
    expect(withMark(romanian(RUBIK), 2, 758)).toBe('UNDECLARED');
    expect(withMark(romanian(RUBIK), 6, 741)).toBe('UNDECLARED');
    expect(withMark(romanian(ZEN), 4, 180)).toBe('UNDECLARED');
    expect(withMark(romanian(ZEN), 6, 180)).toBe('UNDECLARED');
    expect(withMark(romanian(RUBIK), 6, 757)).toBe('UNDECLARED');
    expect(withMark(romanian(RUBIK), 6, 759)).toBe('UNDECLARED');
  });

  it('keeps the own mark in a font with the capital rule but no variant of this mark (Zen Dots)', () => {
    const glyphs = romanian('ZenDots-Regular.ttf');
    expect(classifyExport(glyphs)).toBe('composed accents');
    expect(glyphAt(glyphs.after, 6, 1).glyph).toBe(glyphs.ownGlyph(CEDILLA));
    expect(classifyExport(planted(glyphs, 6, (drawn) => ({ ...drawn, glyph: 162 }), 1))).toBe('UNDECLARED');
  });

  it('keeps the base exact and the count exact', () => {
    const glyphs = romanian(RUBIK);
    const s = glyphs.ownGlyph('S');
    expect(classifyExport(planted(glyphs, 6, (drawn) => ({ ...drawn, glyph: s })))).toBe('UNDECLARED');
    expect(classifyExport(planted(glyphs, 6, (drawn) => ({ ...drawn, x: drawn.x + 0.2 })))).toBe('UNDECLARED');
    expect(classifyExport(planted(glyphs, 6, (drawn) => [drawn, { ...drawn, glyph: 741 }], 1))).toBe('UNDECLARED');
    expect(classifyExport(planted(glyphs, 6, () => null))).toBe('UNDECLARED');
  });

  it('does not take a letter the font has drawn from parts with the variant, either way it was typed', () => {
    // Rubik Vinyl has S-cedilla (94).
    const precomposed = exportGlyphsFor(hb, RUBIK, cp(0x15e));
    expect(precomposed.ownGlyph(cp(0x15e))).toBe(94);
    const fromParts = (glyphs: ExportGlyphs) => ({
      ...glyphs,
      after: [
        { glyph: 91, char: 0, x: glyphs.pens[0], y: 0 },
        { glyph: 758, char: glyphs.text.length > 1 ? 1 : 0, x: glyphs.pens[0] + 0.196, y: 0 },
      ],
    });
    expect(classifyExport(fromParts(precomposed))).toBe('UNDECLARED');
    // Typed S + cedilla: HarfBuzz composes it into 94; parts with the variant are refused by the guard.
    const typed = exportGlyphsFor(hb, RUBIK, `S${CEDILLA}`);
    expect(glyphAt(typed.after, 0).glyph).toBe(94);
    expect(classifyExport(fromParts(typed))).toBe('UNDECLARED');
  });

  it('files a typed capital and cedilla in Zen Tokyo Zoo, and not the variant after a typed lowercase', () => {
    expect(glyphAt(exportGlyphsFor(hb, ZEN, `S${CEDILLA}`).after, 0, 1).glyph).toBe(181);
    // The port's ccmp gives the variant too; HarfBuzz moves it to its anchor.
    expect(classifyExport(exportGlyphsFor(hb, ZEN, `S${CEDILLA}`))).toBe('marks now at their anchors');
    expect(classifyExport(exportGlyphsFor(hb, ZEN, `T${CEDILLA}`))).toBe('marks now at their anchors');
    const lower = exportGlyphsFor(hb, ZEN, `s${CEDILLA}`);
    expect(classifyExport(planted(lower, 0, (drawn) => ({ ...drawn, glyph: 181 }), 1))).toBe('UNDECLARED');
  });

  it('lets nothing else in the export change', () => {
    const zen = romanian(ZEN);
    expect(classifyExport(planted(zen, 1, (drawn) => ({ ...drawn, glyph: drawn.glyph + 1 })))).toBe('UNDECLARED');
    const rubik = romanian(RUBIK);
    expect(classifyExport(planted(rubik, 0, (drawn) => ({ ...drawn, glyph: drawn.glyph + 1 })))).toBe('UNDECLARED');
  });

  it('wants the variant at its anchor on the base', () => {
    const zen = romanian(ZEN);
    const pen = zen.pens[4];
    expect(classifyExport(planted(zen, 4, (drawn) => ({ ...drawn, x: pen }), 1))).toBe('UNDECLARED');
    expect(classifyExport(planted(zen, 4, (drawn) => ({ ...drawn, x: pen + 0.211 }), 1))).toBe('UNDECLARED');
    expect(classifyExport(planted(zen, 4, (drawn) => ({ ...drawn, y: drawn.y + 0.1 }), 1))).toBe('UNDECLARED');
  });
});

describe('marks now at their anchors: the whole export', () => {
  const ACUTE = cp(0x301);
  const fAcuteI = (file: string) => exportGlyphsFor(hb, file, `f${ACUTE}i`);

  it('files the acute on the fi ligature at its MarkLigPos anchor on the first component', () => {
    for (const file of ['InstrumentSerif-Regular.ttf', 'Michroma-Regular.ttf', 'BigShouldersInline-Black.ttf']) {
      const glyphs = fAcuteI(file);
      // Both paths draw the ligature and the mark; only the mark moves.
      expect(glyphs.before.map(({ glyph }) => glyph)).toEqual(glyphs.after.map(({ glyph }) => glyph));
      expect(glyphs.after[0].glyph).not.toBe(glyphs.ownGlyph('f'));
      expect(classifyExport(glyphs)).toBe('marks now at their anchors');
    }
  });

  it('does not take the acute moved off its ligature anchor, or at the second component', () => {
    const glyphs = fAcuteI('InstrumentSerif-Regular.ttf');
    expect(glyphAt(glyphs.after, 0, 1).glyph).toBe(glyphs.ownGlyph(ACUTE));
    expect(classifyExport(planted(glyphs, 0, (drawn) => ({ ...drawn, x: drawn.x + 0.05 }), 1))).toBe('UNDECLARED');
    expect(classifyExport(planted(glyphs, 0, (drawn) => ({ ...drawn, y: drawn.y + 0.05 }), 1))).toBe('UNDECLARED');
    // Component 1's anchor: (358 - 177) / 1000 em.
    expect(classifyExport(planted(glyphs, 0, (drawn) => ({ ...drawn, x: 0.181 }), 1))).toBe('UNDECLARED');
  });

  it('files the acute Cal Sans draws after the i at its MarkBasePos anchor on the i, and not elsewhere', () => {
    const glyphs = fAcuteI('CalSans-Regular.ttf');
    // Both paths draw f, i, acute: the acute follows the i, not the f.
    const own = [glyphs.ownGlyph('f'), glyphs.ownGlyph('i'), glyphs.ownGlyph(ACUTE)];
    expect(glyphs.after.map(({ glyph }) => glyph)).toEqual(own);
    expect(classifyExport(glyphs)).toBe('marks now at their anchors');
    expect(classifyExport(planted(glyphs, 0, (drawn) => ({ ...drawn, x: drawn.x + 0.05 }), 2))).toBe('UNDECLARED');
    // At the f's anchor instead: (0.208, 0.208) em.
    expect(classifyExport(planted(glyphs, 0, (drawn) => ({ ...drawn, x: 0.208, y: 0.208 }), 2))).toBe('UNDECLARED');
  });

  it('does not take the capital cedilla of a typed S and U+0327 in Zen Tokyo Zoo off its anchor', () => {
    const glyphs = exportGlyphsFor(hb, ZEN, `S${CEDILLA}`);
    const pen = glyphs.pens[0];
    expect(classifyExport(planted(glyphs, 0, (drawn) => ({ ...drawn, x: pen }), 1))).toBe('UNDECLARED');
    expect(classifyExport(planted(glyphs, 0, (drawn) => ({ ...drawn, x: pen + 0.211 }), 1))).toBe('UNDECLARED');
  });
});
