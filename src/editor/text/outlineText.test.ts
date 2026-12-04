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
  // Glyphs from HarfBuzz, as the app reads its fonts.
  const font = parseOutlineFont(bytes, () => createShapingFont(hb, bytes))!;
  const fonts: FontOutlineProvider = {
    getOutlineFont: () => ({ ok: true, font, synthetic: { bold: true, italic: false } }),
  };
  const item = createTextItem({ text, fontSize: 100, fontWeight: 'bold', stroke: '#2563ebff', strokeWidth: 4, width: 2000 });
  const shapes = outlineShapes(item, layoutText(item, getRenderBox(item), fakeMeasurer), fonts, fakeMeasurer) ?? [];
  return shapes.reduce((total, shape) => total + parsePathData(shape.d).filter((command) => command.type === 'M').length, 0);
}

let hb: HarfBuzz;

describe("the canvas's faked-bold outline", () => {
  beforeAll(async () => {
    hb = await loadShaper();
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

  // What the export refuses, the canvas does not draw from the contours either:
  // it keeps the browser's own outline, laid out as the browser lays out its fill.
  describe('of text the export cannot draw', () => {
    const FONT = 'Albertus MT Std Regular.otf';
    const shapesOf = (text: string) => {
      const bytes = loadBundledFontBytes(FONT);
      const font = parseOutlineFont(bytes, () => createShapingFont(hb, bytes))!;
      const fonts: FontOutlineProvider = {
        getOutlineFont: () => ({ ok: true, font, synthetic: { bold: true, italic: false } }),
      };
      // Faked bold, an outline and a see-through fill: the text that wants its outline from the contours.
      const item = createTextItem({
        text,
        fontSize: 100,
        fontWeight: 'bold',
        fill: '#dc262680',
        stroke: '#2563ebff',
        strokeWidth: 4,
        width: 2000,
      });
      return outlineShapes(item, layoutText(item, getRenderBox(item), fakeMeasurer), fonts, fakeMeasurer);
    };

    it('draws exportable text from its contours', () => {
      expect(shapesOf('Hamburg')?.length).toBeGreaterThan(0);
    });

    it('draws no contour outline for right-to-left text', () => {
      expect(shapesOf(`ab ${String.fromCodePoint(0x5d0, 0x5d1)}`)).toBeNull();
    });

    it('draws no contour outline for a character no font has (no outlined box)', () => {
      expect(shapesOf(`ab${String.fromCodePoint(0x6f22)}`)).toBeNull();
    });
  });
});
