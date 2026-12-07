import { describe, expect, it } from 'vitest';

import { formatSvgExportWarnings } from './svgExportMessages';
import type { OutlineUnavailableReason } from '../../text/types';
import type { SvgExportWarning } from './svgExportTypes';

function warning(itemName: string, fontFamily: string, reason: OutlineUnavailableReason): SvgExportWarning {
  return { kind: 'unvectorizable-text', itemId: `id-${itemName}`, itemName, fontFamily, reason };
}

describe('formatSvgExportWarnings', () => {
  it('says a layer in a system font cannot go into an SVG, and what to do', () => {
    expect(formatSvgExportWarnings([warning('Headline', 'Arial', 'system-font')])).toBe(
      "Can't export to SVG. “Headline” (Arial) uses a system font, which cannot be put into an SVG: " +
        'switch it to a bundled or uploaded font. You can still export as PNG.',
    );
  });

  it('names a generator whose picture could not be drawn, after the text reasons (B87)', () => {
    const generator: SvgExportWarning = { kind: 'unrasterizable-generator', itemId: 'g', itemName: 'Vignette' };
    expect(formatSvgExportWarnings([generator, warning('Headline', 'Arial', 'system-font')])).toBe(
      "Can't export to SVG. “Headline” (Arial) uses a system font, which cannot be put into an SVG: " +
        'switch it to a bundled or uploaded font. The picture of “Vignette” could not be drawn: the browser may be ' +
        'short of memory, so close other tabs and export again. You can still export as PNG.',
    );
  });

  it('says a font file could not be loaded, and that the next export tries again', () => {
    expect(formatSvgExportWarnings([warning('Headline', 'Acme', 'no-bytes')])).toBe(
      "Can't export to SVG. The font file of “Headline” (Acme) could not be loaded: " +
        'export again to try once more, or switch to another font. You can still export as PNG.',
    );
    expect(
      formatSvgExportWarnings([warning('Headline', 'Acme', 'no-bytes'), warning('Price', 'Bolt', 'no-bytes')]),
    ).toContain('could not be loaded: export again to try once more, or switch to other fonts.');
  });

  it('says a font file could not be read', () => {
    expect(formatSvgExportWarnings([warning('Headline', 'Acme', 'parse-failed')])).toBe(
      "Can't export to SVG. The font file of “Headline” (Acme) could not be read: " +
        'switch it to another font. You can still export as PNG.',
    );
  });

  it('says a stored font did not load', () => {
    expect(formatSvgExportWarnings([warning('Headline', 'Acme', 'font-missing')])).toBe(
      "Can't export to SVG. The font of “Headline” (Acme) did not load in this session: " +
        'reload the page or upload the font again, or switch to another font. You can still export as PNG.',
    );
    expect(
      formatSvgExportWarnings([warning('Headline', 'Acme', 'font-missing'), warning('Price', 'Bolt', 'font-missing')]),
    ).toContain('The fonts of “Headline” (Acme) and “Price” (Bolt) did not load in this session');
  });

  it('says the emoji font a layer needs did not load', () => {
    expect(formatSvgExportWarnings([warning('Headline', 'Noto Emoji', 'fallback-unavailable')])).toBe(
      "Can't export to SVG. “Headline” (Noto Emoji) has characters only the emoji font can draw, and it did not " +
        'load: reload the page, or take those characters out. You can still export as PNG.',
    );
    expect(
      formatSvgExportWarnings([
        warning('Headline', 'Noto Emoji', 'fallback-unavailable'),
        warning('Price', 'Noto Emoji', 'fallback-unavailable'),
      ]),
    ).toContain('“Headline” (Noto Emoji) and “Price” (Noto Emoji) have characters only the emoji font can draw');
  });

  it('groups the layers by reason, one sentence each, in the order the reasons came', () => {
    const message = formatSvgExportWarnings([
      warning('Headline', 'Arial', 'system-font'),
      warning('Price', 'Acme', 'parse-failed'),
      warning('Tagline', 'Impact', 'system-font'),
    ]);

    expect(message).toBe(
      "Can't export to SVG. “Headline” (Arial) and “Tagline” (Impact) use system fonts, which cannot be put " +
        'into an SVG: switch them to bundled or uploaded fonts. The font file of “Price” (Acme) could not be ' +
        'read: switch it to another font. You can still export as PNG.',
    );
  });

  // Decision 13 of the plan to A: an SVG export that refuses a text says that
  // PNG export still works, whatever the reason. A reason added to the type
  // fails to compile here until it is listed.
  it('says for every reason, alone or with others, that PNG export still works', () => {
    const reasons = Object.keys({
      'system-font': true,
      'no-bytes': true,
      'parse-failed': true,
      'font-missing': true,
      'fallback-unavailable': true,
      'shaper-unavailable': true,
      'shaper-needs-reload': true,
      'right-to-left': true,
      'cursive-attachment': true,
      'missing-glyphs': true,
    } satisfies Record<OutlineUnavailableReason, true>) as OutlineUnavailableReason[];

    for (const reason of reasons) {
      expect(formatSvgExportWarnings([warning('Headline', 'Acme', reason)])).toMatch(
        /^Can't export to SVG\. .+ You can still export as PNG\.$/,
      );
      expect(
        formatSvgExportWarnings([warning('Headline', 'Acme', reason), warning('Price', 'Bolt', reason)]),
      ).toMatch(/ You can still export as PNG\.$/);
    }
    expect(formatSvgExportWarnings(reasons.map((reason) => warning(reason, 'Acme', reason)))).toMatch(
      /[^.]\. You can still export as PNG\.$/,
    );
  });

  it('says once that the text shaper did not load, and that trying again may help', () => {
    const message = formatSvgExportWarnings([
      warning('Headline', 'Barlow', 'shaper-unavailable'),
      warning('Price', 'Albertus', 'shaper-unavailable'),
    ]);

    expect(message).toBe(
      "Can't export to SVG. The text shaper SVG export needs could not be loaded: check your connection and " +
        'export again. You can still export as PNG.',
    );
  });

  // The browser does not import a module again that failed to import, before a reload.
  it('says to reload the page when the shaper failed in a way only a reload tries again', () => {
    expect(formatSvgExportWarnings([warning('Headline', 'Barlow', 'shaper-needs-reload')])).toBe(
      "Can't export to SVG. The text shaper SVG export needs could not be loaded: check your connection and " +
        'reload the page. You can still export as PNG.',
    );
  });

  it('names a layer once, however many of its runs warned', () => {
    const headline = warning('Headline', 'Arial', 'system-font');

    expect(formatSvgExportWarnings([headline, headline, headline])).toContain('“Headline” (Arial) uses a system font');
  });

  it('counts the layers past the fourth instead of naming them', () => {
    const message = formatSvgExportWarnings(
      ['A', 'B', 'C', 'D', 'E', 'F'].map((name) => warning(name, 'Arial', 'system-font')),
    );

    expect(message).toContain('“A” (Arial), “B” (Arial), “C” (Arial) and 3 more layers use system fonts');
  });
});
