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

  it('says a font file could not be loaded', () => {
    expect(formatSvgExportWarnings([warning('Headline', 'Acme', 'no-bytes')])).toBe(
      "Can't export to SVG. The font file of “Headline” (Acme) could not be loaded: " +
        'upload the font again, or switch to another. You can still export as PNG.',
    );
  });

  it('says a font file could not be read', () => {
    expect(formatSvgExportWarnings([warning('Headline', 'Acme', 'parse-failed')])).toBe(
      "Can't export to SVG. The font file of “Headline” (Acme) could not be read: " +
        'switch it to another font. You can still export as PNG.',
    );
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
