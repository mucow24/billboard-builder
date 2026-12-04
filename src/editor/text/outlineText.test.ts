// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';

import { createTextItem } from '../document/documentDefaults';
import { getRenderBox } from '../geometry/renderBox';
import { loadBundledFontBytes } from '../../test/bundledFonts';
import { fakeMeasurer } from '../../test/svgExportFakes';
import { parsePathData } from '../../test/svgPathData';
import { parseOutlineFont } from './glyphOutline';
import { layoutText } from './layoutText';
import { outlineShapes } from './outlineText';
import { createShapingFont } from './shape';
import { type HarfBuzz, loadShaper } from './shaper';
import type { FontOutlineProvider } from './types';

const ZWJ = String.fromCodePoint(0x200d);
const SOFT_HYPHEN = String.fromCodePoint(0xad);

/**
 * The contours of the outline the canvas draws for faked-bold `text` in `file`
 * (`outlineShapes`, which `drawContourOutline` strokes), as for an outlined
 * bold text in a family without a bold file.
 */
function fakedBoldOutlineContours(file: string, text: string): number {
  const bytes = loadBundledFontBytes(file);
  // Glyphs from HarfBuzz, as the app reads its fonts, or from the GSUB port until A11 deletes it.
  const font = (hb ? parseOutlineFont(bytes, () => createShapingFont(hb!, bytes)) : parseOutlineFont(bytes))!;
  const fonts: FontOutlineProvider = {
    getOutlineFont: () => ({ ok: true, font, synthetic: { bold: true, italic: false } }),
  };
  const item = createTextItem({ text, fontSize: 100, fontWeight: 'bold', stroke: '#2563ebff', strokeWidth: 4, width: 2000 });
  const shapes = outlineShapes(item, layoutText(item, getRenderBox(item), fakeMeasurer), fonts, fakeMeasurer) ?? [];
  return shapes.reduce((total, shape) => total + parsePathData(shape.d).filter((command) => command.type === 'M').length, 0);
}

/** The shaper the fonts are read with; undefined for the port. */
let hb: HarfBuzz | undefined;

describe.each([
  ['with HarfBuzz', true],
  ['with the GSUB port', false],
])("the canvas's faked-bold outline, %s", (_, shaped) => {
  beforeAll(async () => {
    hb = shaped ? await loadShaper() : undefined;
  });

  it.each(['Albertus MT Std Regular.otf', 'AROW.otf', 'Barlow-Regular.ttf'])(
    'outlines nothing for a joiner or a soft hyphen in %s',
    (file) => {
      const plain = fakedBoldOutlineContours(file, 'xy');
      expect(plain).toBeGreaterThan(0);
      expect(fakedBoldOutlineContours(file, `x${ZWJ}y`)).toBe(plain);
      expect(fakedBoldOutlineContours(file, `x${SOFT_HYPHEN}y`)).toBe(plain);
    },
  );

  it("outlines a tab as the font's space, which the canvas draws there", () => {
    // Jersey 10 Charted has an inked space and no tab glyph.
    const FONT = 'Jersey-10-Charted-Regular.ttf';
    const TAB = String.fromCodePoint(0x09);
    expect(fakedBoldOutlineContours(FONT, `x${TAB}y`)).toBe(fakedBoldOutlineContours(FONT, 'x y'));
    expect(fakedBoldOutlineContours(FONT, 'x y')).toBeGreaterThan(fakedBoldOutlineContours(FONT, 'xy'));
  });
});
