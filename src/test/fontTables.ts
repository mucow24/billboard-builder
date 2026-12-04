/**
 * Readers of a font's own tables for the safety net (harfbuzzSafetyNet.ts),
 * so that what HarfBuzz draws is judged against the font, never against
 * HarfBuzz itself:
 *
 * - `caseFormReader`: the variant of a combining mark that the font's ccmp
 *   feature puts after a base (a capital's cedilla), read from its GSUB as
 *   opentype.js parses it;
 * - `markOffsetReader` and `markLigatureOffsetReader`: where the font's GPOS
 *   attaches a mark to a base (MarkBasePos) or to a component of a ligature
 *   (MarkLigPos), read from the table's bytes, which opentype.js does not
 *   parse.
 */

/** A coverage table as opentype.js parses it. */
interface Coverage {
  format: number;
  glyphs?: number[];
  ranges?: { start: number; end: number; index: number }[];
}

interface Subtable {
  substFormat?: number;
  coverage?: Coverage;
  deltaGlyphId?: number;
  substitute?: number[];
  backtrackCoverage?: Coverage[];
  inputCoverage?: Coverage[];
  lookaheadCoverage?: Coverage[];
  lookupRecords?: { sequenceIndex: number; lookupListIndex: number }[];
}

interface Lookup {
  lookupType: number;
  lookupFlag: number;
  subtables: Subtable[];
}

/** What `caseFormReader` reads of GSUB as opentype.js parses it. */
export interface GsubTables {
  scripts?: {
    tag: string;
    script: { defaultLangSys?: { featureIndexes: number[] } };
  }[];
  features?: { tag: string; feature: { lookupListIndexes: number[] } }[];
  lookups?: Lookup[];
}

/** The OpenType script tag of a base's run, for the scripts the reader knows. */
export type BaseScript = 'latn' | 'cyrl' | 'grek';

function coverageIndex(coverage: Coverage | undefined, glyph: number): number {
  if (!coverage) return -1;
  if (coverage.format === 1) return coverage.glyphs?.indexOf(glyph) ?? -1;
  for (const range of coverage.ranges ?? []) {
    if (glyph >= range.start && glyph <= range.end) return range.index + glyph - range.start;
  }
  return -1;
}

/** The image of `glyph` under a single substitution lookup (type 1), or undefined where it does not cover it. */
function singleImage(lookup: Lookup, glyph: number): number | undefined {
  for (const subtable of lookup.subtables) {
    const index = coverageIndex(subtable.coverage, glyph);
    if (index < 0) continue;
    if (subtable.substFormat === 1) return (glyph + (subtable.deltaGlyphId ?? 0) + 65536) % 65536;
    return subtable.substitute?.[index];
  }
  return undefined;
}

/**
 * The mark glyph the font's ccmp feature puts in place of mark `mark` after
 * base `base` (both the font's own glyphs), in a run of `script`: a number;
 * undefined where it keeps the mark's own glyph; false where the reader finds
 * a rule it cannot follow, or a second change of the variant.
 *
 * As HarfBuzz picks them: the script's table, else DFLT, else dflt, else
 * latn; its default language system only (the export shapes without a
 * language); the ccmp feature only. In each ccmp lookup, in lookup order,
 * only a chaining context lookup (type 6) with no lookup flags is read, and
 * its subtables are tried in order. A subtable matches when it is format 3,
 * with one input coverage that has the mark, no lookahead, and no backtrack
 * or one that has the base. A subtable it cannot decide (format 1 or 2, a
 * lookahead, several input or backtrack coverages) is skipped. The first
 * subtable that matches ends the lookup: with no lookup record nothing
 * changes; with one record at sequence index 0 that calls a single
 * substitution (type 1), the mark becomes that lookup's image of it, where
 * the lookup covers it.
 */
export function caseFormReader(gsub: GsubTables | undefined) {
  return (base: number, mark: number, script: BaseScript | undefined): number | undefined | false => {
    if (!gsub || !script) return undefined;
    const record = [script, 'DFLT', 'dflt', 'latn']
      .map((tag) => gsub.scripts?.find((candidate) => candidate.tag === tag))
      .find(Boolean);
    const langSys = record?.script.defaultLangSys;
    if (!langSys) return undefined;
    const lookups = gsub.lookups ?? [];
    const ccmp = [
      ...new Set(
        langSys.featureIndexes
          .map((index) => gsub.features?.[index])
          .filter((feature) => feature?.tag === 'ccmp')
          .flatMap((feature) => feature!.feature.lookupListIndexes),
      ),
    ].sort((a, b) => a - b);

    let current = mark;
    let changed = false;
    for (const lookupIndex of ccmp) {
      const lookup = lookups[lookupIndex];
      if (!lookup || lookup.lookupType !== 6 || lookup.lookupFlag !== 0) continue;
      for (const subtable of lookup.subtables) {
        const input = subtable.inputCoverage ?? [];
        const backtrack = subtable.backtrackCoverage ?? [];
        const decidable =
          subtable.substFormat === 3 &&
          input.length === 1 &&
          (subtable.lookaheadCoverage ?? []).length === 0 &&
          backtrack.length <= 1;
        if (!decidable) continue;
        if (coverageIndex(input[0], current) < 0) continue;
        if (backtrack.length === 1 && coverageIndex(backtrack[0], base) < 0) continue;
        // The first subtable that matches ends this lookup.
        const records = subtable.lookupRecords ?? [];
        if (records.length === 0) break;
        if (records.length !== 1 || records[0].sequenceIndex !== 0) return false;
        const called = lookups[records[0].lookupListIndex];
        if (!called || called.lookupType !== 1) return false;
        const image = singleImage(called, current);
        if (image === undefined) break;
        if (changed) return false;
        current = image;
        changed = true;
        break;
      }
    }
    return changed ? current : undefined;
  };
}

/** The bytes of the table `tag` of an sfnt (TrueType or OpenType file), or undefined. */
function sfntTable(sfnt: ArrayBuffer, tag: string): DataView | undefined {
  const view = new DataView(sfnt);
  const numTables = view.getUint16(4);
  for (let index = 0; index < numTables; index += 1) {
    const entry = 12 + index * 16;
    const name = String.fromCharCode(...[0, 1, 2, 3].map((offset) => view.getUint8(entry + offset)));
    if (name === tag) return new DataView(sfnt, view.getUint32(entry + 8), view.getUint32(entry + 12));
  }
  return undefined;
}

function coverageIndexAt(view: DataView, at: number, glyph: number): number {
  const format = view.getUint16(at);
  const count = view.getUint16(at + 2);
  if (format === 1) {
    for (let index = 0; index < count; index += 1) if (view.getUint16(at + 4 + index * 2) === glyph) return index;
    return -1;
  }
  for (let index = 0; index < count; index += 1) {
    const range = at + 4 + index * 6;
    const start = view.getUint16(range);
    const end = view.getUint16(range + 2);
    if (glyph >= start && glyph <= end) return view.getUint16(range + 4) + glyph - start;
  }
  return -1;
}

const anchorAt = (view: DataView, at: number) => ({ x: view.getInt16(at + 2), y: view.getInt16(at + 4) });

/**
 * The format 1 subtables of lookup type `type` (also inside an Extension) in
 * the lookups of GPOS's 'mark' feature, in lookup order.
 */
function markFeatureSubtables(gpos: DataView | undefined, type: number): number[] {
  if (!gpos) return [];
  const lookupIndexes = new Set<number>();
  const featureList = gpos.getUint16(6);
  for (let index = 0; index < gpos.getUint16(featureList); index += 1) {
    const record = featureList + 2 + index * 6;
    const tag = String.fromCharCode(...[0, 1, 2, 3].map((offset) => gpos.getUint8(record + offset)));
    if (tag !== 'mark') continue;
    const feature = featureList + gpos.getUint16(record + 4);
    for (let lookup = 0; lookup < gpos.getUint16(feature + 2); lookup += 1) {
      lookupIndexes.add(gpos.getUint16(feature + 4 + lookup * 2));
    }
  }
  const subtables: number[] = [];
  const lookupList = gpos.getUint16(8);
  for (const lookupIndex of [...lookupIndexes].sort((a, b) => a - b)) {
    const lookup = lookupList + gpos.getUint16(lookupList + 2 + lookupIndex * 2);
    const lookupType = gpos.getUint16(lookup);
    for (let index = 0; index < gpos.getUint16(lookup + 4); index += 1) {
      let subtable = lookup + gpos.getUint16(lookup + 6 + index * 2);
      if (lookupType === 9) {
        if (gpos.getUint16(subtable + 2) !== type) continue;
        subtable += gpos.getUint32(subtable + 4);
      } else if (lookupType !== type) {
        continue;
      }
      if (gpos.getUint16(subtable) === 1) subtables.push(subtable);
    }
  }
  return subtables;
}

/**
 * Where the first of `subtables` (MarkBasePos or MarkLigPos, format 1) that
 * covers `mark` and `base` attaches the mark, in em from the base's origin:
 * the anchor `anchorOf` picks for the base, less the mark's.
 */
function attachment(
  gpos: DataView | undefined,
  subtables: number[],
  unitsPerEm: number,
  base: number,
  mark: number,
  anchorOf: (array: number, baseIndex: number, classCount: number, markClass: number) => number | undefined,
): { x: number; y: number } | undefined {
  if (!gpos) return undefined;
  for (const subtable of subtables) {
    const markIndex = coverageIndexAt(gpos, subtable + gpos.getUint16(subtable + 2), mark);
    const baseIndex = coverageIndexAt(gpos, subtable + gpos.getUint16(subtable + 4), base);
    if (markIndex < 0 || baseIndex < 0) continue;
    const classCount = gpos.getUint16(subtable + 6);
    const markArray = subtable + gpos.getUint16(subtable + 8);
    const markRecord = markArray + 2 + markIndex * 4;
    const baseAnchor = anchorOf(subtable + gpos.getUint16(subtable + 10), baseIndex, classCount, gpos.getUint16(markRecord));
    if (baseAnchor === undefined) continue;
    const markAnchor = anchorAt(gpos, markArray + gpos.getUint16(markRecord + 2));
    const { x, y } = anchorAt(gpos, baseAnchor);
    return { x: (x - markAnchor.x) / unitsPerEm, y: (y - markAnchor.y) / unitsPerEm };
  }
  return undefined;
}

/**
 * Where the font's GPOS attaches mark `mark` to base `base`, in em from the
 * base's origin: the base's anchor less the mark's, from the first MarkBasePos
 * subtable (lookup type 4, also inside an Extension) of a lookup of the
 * 'mark' feature that has both; undefined where none has them.
 */
export function markOffsetReader(sfnt: ArrayBuffer, unitsPerEm: number) {
  const gpos = sfntTable(sfnt, 'GPOS');
  const subtables = markFeatureSubtables(gpos, 4);
  return (base: number, mark: number) =>
    attachment(gpos, subtables, unitsPerEm, base, mark, (baseArray, baseIndex, classCount, markClass) => {
      const offset = gpos!.getUint16(baseArray + 2 + (baseIndex * classCount + markClass) * 2);
      return offset === 0 ? undefined : baseArray + offset;
    });
}

/**
 * Where the font's GPOS attaches mark `mark` to component `component`
 * (counted from 0) of ligature `ligature`, in em from the ligature's origin:
 * as `markOffsetReader`, from MarkLigPos (lookup type 5); undefined where no
 * subtable has an anchor for that component.
 */
export function markLigatureOffsetReader(sfnt: ArrayBuffer, unitsPerEm: number) {
  const gpos = sfntTable(sfnt, 'GPOS');
  const subtables = markFeatureSubtables(gpos, 5);
  return (ligature: number, component: number, mark: number) =>
    attachment(gpos, subtables, unitsPerEm, ligature, mark, (ligatureArray, ligatureIndex, classCount, markClass) => {
      const attach = ligatureArray + gpos!.getUint16(ligatureArray + 2 + ligatureIndex * 2);
      if (component >= gpos!.getUint16(attach)) return undefined;
      const offset = gpos!.getUint16(attach + 2 + (component * classCount + markClass) * 2);
      return offset === 0 ? undefined : attach + offset;
    });
}
