// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';

import { type DiffResult, runDifferentialTest, summarize } from '../../test/harfbuzzDiff';

/**
 * The differential test of the GSUB port against HarfBuzz (step A10 of
 * docs/reviews/plan-to-a-2026-12-03.md, move `TXA/T7`): every bundled font
 * shapes a fixed corpus through `createGlyphSubstituter` and through
 * harfbuzzjs, and the glyph ids drawn at each character are compared. The
 * comparison itself is in src/test/harfbuzzDiff.ts; the report with every
 * disagreement is docs/spikes/a10-harfbuzz-diff.md, written by
 * `npm run harfbuzz:diff`.
 *
 * Where the two disagree is recorded in a snapshot, so a change to the port,
 * to HarfBuzz or to the fonts shows as a change to that file. The tests below
 * it pin the findings the report rests on.
 */
describe('the GSUB port against HarfBuzz', () => {
  let result: DiffResult;

  beforeAll(() => {
    result = runDifferentialTest();
  }, 120_000);

  it('records where the two disagree', async () => {
    await expect(summarize(result)).toMatchFileSnapshot('__snapshots__/glyphSubstitution.harfbuzz.txt');
  });

  it('reads every bundled font with both', () => {
    expect(result.fonts.length).toBeGreaterThan(200);
    expect(result.fonts.filter((font) => !font.readable)).toEqual([]);
  });

  // The port's substitution engine: for the scripts it shapes, with nothing
  // invisible or combining in the text, it draws the same glyphs as HarfBuzz.
  it('draws the same glyphs as HarfBuzz for ligatures, alternates, small caps and kerning pairs', () => {
    const plain = result.disagreements.filter((disagreement) =>
      ['ligatures', 'contextual', 'small caps', 'kerning', 'missing'].includes(disagreement.category),
    );
    expect(plain.map((disagreement) => disagreement.kind)).toEqual(
      plain.map(() => 'same glyphs, other grouping'),
    );
  });

  it('leaves alone what HarfBuzz composes, decomposes and hides', () => {
    const kinds = new Set(result.disagreements.map((disagreement) => disagreement.kind));
    expect(kinds).toContain('normalization');
    expect(kinds).toContain('no ink, port draws ink');
    expect(kinds).toContain('unshaped script');
  });
});
