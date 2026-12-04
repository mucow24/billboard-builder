// @vitest-environment node
import * as opentype from 'opentype.js';
import { describe, expect, it } from 'vitest';

import { SHAPING_FEATURES } from '../editor/text/shape';
import { loadBundledFontBytes } from './bundledFonts';
import { caseFormReader, type GsubTables, markLigatureOffsetReader, markOffsetReader } from './fontTables';

const gsubOf = (file: string) => opentype.parse(loadBundledFontBytes(file)).tables.gsub as GsubTables;

describe('caseFormReader on the bundled fonts', () => {
  // The reader stands for HarfBuzz's ccmp; turning ccmp off in the shaper must break this test.
  it('reads the feature the shaper turns on', () => {
    expect(SHAPING_FEATURES).toContainEqual(['ccmp', 1]);
  });

  it("finds the capital cedilla after a capital, past an earlier subtable that has the mark (mark after mark)", () => {
    expect(caseFormReader(gsubOf('RubikVinyl-Regular.ttf'))(97, 741, 'latn')).toBe(758);
    const zen = caseFormReader(gsubOf('ZenTokyoZoo-Regular.ttf'));
    expect(zen(54, 180, 'latn')).toBe(181);
    expect(zen(55, 180, 'latn')).toBe(181);
  });

  it('keeps the own mark after a lowercase letter, skipping subtables it cannot decide', () => {
    expect(caseFormReader(gsubOf('RubikVinyl-Regular.ttf'))(229, 741, 'latn')).toBeUndefined();
    const zen = caseFormReader(gsubOf('ZenTokyoZoo-Regular.ttf'));
    expect(zen(86, 180, 'latn')).toBeUndefined();
    expect(zen(87, 180, 'latn')).toBeUndefined();
  });

  it("reads the script table HarfBuzz picks for the base's run", () => {
    const poiret = caseFormReader(gsubOf('PoiretOne-Regular.ttf'));
    expect(poiret(189, 784, 'latn')).toBe(809);
    expect(poiret(414, 784, 'cyrl')).toBeUndefined();
    // Rubik Vinyl has no cyrl table: DFLT's ccmp applies.
    expect(caseFormReader(gsubOf('RubikVinyl-Regular.ttf'))(267, 741, 'cyrl')).toBe(758);
  });
});

// Hand-built tables in the shape opentype.js parses GSUB into.
const coverage = (...glyphs: number[]) => ({ format: 1, glyphs });
const single = (from: number, to: number) => ({ lookupType: 1, lookupFlag: 0, subtables: [{ substFormat: 2, coverage: coverage(from), substitute: [to] }] });
const chain = (subtables: object[], lookupFlag = 0) => ({ lookupType: 6, lookupFlag, subtables });
const capitalRule = (base: number, mark: number, lookupListIndex: number) => ({
  substFormat: 3,
  backtrackCoverage: [coverage(base)],
  inputCoverage: [coverage(mark)],
  lookaheadCoverage: [],
  lookupRecords: [{ sequenceIndex: 0, lookupListIndex }],
});

function gsub(lookups: object[], features: { tag: string; lookups: number[] }[], language?: string): GsubTables {
  const featureList = features.map(({ tag, lookups: indexes }) => ({ tag, feature: { lookupListIndexes: indexes } }));
  const langSys = { featureIndexes: featureList.map((_, index) => index) };
  return {
    scripts: [
      {
        tag: 'latn',
        script: language ? { defaultLangSys: { featureIndexes: [] } } : { defaultLangSys: langSys },
        ...(language ? { langSysRecords: [{ tag: language, langSys }] } : {}),
      },
    ],
    features: featureList,
    lookups: lookups as GsubTables['lookups'],
  };
}

const B = 10; // a capital
const M = 20; // a mark
const V = 21; // its variant
const W = 22; // a variant of the variant

describe('caseFormReader on made-up tables', () => {
  it('gives the variant for the capital rule of ccmp', () => {
    expect(caseFormReader(gsub([chain([capitalRule(B, M, 1)]), single(M, V)], [{ tag: 'ccmp', lookups: [0] }]))(B, M, 'latn')).toBe(V);
  });

  it.each(['case', 'aalt', 'salt', 'ss01'])('ignores the rule in %s, a feature off by default', (tag) => {
    expect(caseFormReader(gsub([chain([capitalRule(B, M, 1)]), single(M, V)], [{ tag, lookups: [0] }]))(B, M, 'latn')).toBeUndefined();
  });

  it('ignores a rule only in a language system, as the export shapes without one', () => {
    expect(
      caseFormReader(gsub([chain([capitalRule(B, M, 1)]), single(M, V)], [{ tag: 'ccmp', lookups: [0] }], 'ROM '))(B, M, 'latn'),
    ).toBeUndefined();
  });

  it('gives no variant where the backtrack lacks the base, or an earlier matching rule changes nothing', () => {
    expect(caseFormReader(gsub([chain([capitalRule(B + 1, M, 1)]), single(M, V)], [{ tag: 'ccmp', lookups: [0] }]))(B, M, 'latn')).toBeUndefined();
    const ignoreFirst = { ...capitalRule(B, M, 1), lookupRecords: [] };
    expect(
      caseFormReader(gsub([chain([ignoreFirst, capitalRule(B, M, 1)]), single(M, V)], [{ tag: 'ccmp', lookups: [0] }]))(B, M, 'latn'),
    ).toBeUndefined();
  });

  it('fails on a rule it cannot follow, and on a second change of the variant', () => {
    const twoRecords = { ...capitalRule(B, M, 1), lookupRecords: [{ sequenceIndex: 0, lookupListIndex: 1 }, { sequenceIndex: 0, lookupListIndex: 1 }] };
    expect(caseFormReader(gsub([chain([twoRecords]), single(M, V)], [{ tag: 'ccmp', lookups: [0] }]))(B, M, 'latn')).toBe(false);
    for (const lookupType of [2, 3, 4]) {
      const nested = { lookupType, lookupFlag: 0, subtables: [] };
      expect(caseFormReader(gsub([chain([capitalRule(B, M, 1)]), nested], [{ tag: 'ccmp', lookups: [0] }]))(B, M, 'latn')).toBe(false);
    }
    const twice = gsub(
      [chain([capitalRule(B, M, 1)]), single(M, V), chain([capitalRule(B, V, 3)]), single(V, W)],
      [{ tag: 'ccmp', lookups: [0, 2] }],
    );
    expect(caseFormReader(twice)(B, M, 'latn')).toBe(false);
  });

  it('skips, without failing, a format 2 subtable, a lookahead and a lookup with flags', () => {
    const format2 = { substFormat: 2, coverage: coverage(M) };
    const lookahead = { ...capitalRule(B, M, 1), lookaheadCoverage: [coverage(M)] };
    expect(
      caseFormReader(gsub([chain([format2, lookahead, capitalRule(B, M, 1)]), single(M, V)], [{ tag: 'ccmp', lookups: [0] }]))(B, M, 'latn'),
    ).toBe(V);
    expect(
      caseFormReader(gsub([chain([capitalRule(B, M, 1)], 8), single(M, V)], [{ tag: 'ccmp', lookups: [0] }]))(B, M, 'latn'),
    ).toBeUndefined();
  });
});

describe('markOffsetReader', () => {
  it("gives the base's anchor less the mark's, from the font's GPOS", () => {
    const rubik = markOffsetReader(loadBundledFontBytes('RubikVinyl-Regular.ttf'), 1000);
    expect(rubik(97, 758)).toEqual({ x: 0.196, y: 0 });
    expect(rubik(229, 741)).toEqual({ x: 0.17, y: 0 });
    // Both fonts have 1000 units per em.
    const zen = markOffsetReader(loadBundledFontBytes('ZenTokyoZoo-Regular.ttf'), 1000);
    expect(zen(54, 181)).toEqual({ x: 0.18, y: 0 });
    expect(zen(55, 181)).toEqual({ x: 0.171, y: 0 });
    // The plain cedilla would sit elsewhere on a capital.
    expect(zen(54, 180)?.x).toBeCloseTo(0.211, 6);
  });

  it('gives nothing for a pair the font does not attach', () => {
    expect(markOffsetReader(loadBundledFontBytes('AKONY.ttf'), 1000)(91, 320)).toBeUndefined();
  });
});

describe('markLigatureOffsetReader', () => {
  it("gives the component's anchor less the mark's, from the font's GPOS", () => {
    const instrument = markLigatureOffsetReader(loadBundledFontBytes('InstrumentSerif-Regular.ttf'), 1000);
    // f_i (267) and the acute (351): components at (119, 740) and (358, 740), the mark at (177, 510).
    expect(instrument(267, 0, 351)).toEqual({ x: -0.058, y: 0.23 });
    expect(instrument(267, 1, 351)).toEqual({ x: 0.181, y: 0.23 });
    expect(instrument(267, 2, 351)).toBeUndefined();
    const michroma = markLigatureOffsetReader(loadBundledFontBytes('Michroma-Regular.ttf'), 2048);
    expect(michroma(349, 0, 471)).toEqual({ x: (713 - 416) / 2048, y: (1468 - 1152) / 2048 });
  });

  it('gives nothing for a glyph that is not a ligature', () => {
    expect(markLigatureOffsetReader(loadBundledFontBytes('InstrumentSerif-Regular.ttf'), 1000)(146, 0, 351)).toBeUndefined();
  });
});
