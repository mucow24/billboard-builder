import type { NodeRasterizer, SvgExportDeps } from '../editor/io/svg/svgExportTypes';
import type { FontOutlineProvider, OutlineFont, TextMeasure } from '../editor/text/types';

/**
 * Deterministic injected fakes for SVG-export unit tests. The test canvas
 * (fakeCanvasContext.ts) measures but draws nothing, so rasterization is
 * impossible here; these stand in with simpler numbers still, so glyph
 * positions and emitted markup are assertable at a glance.
 * (Real fidelity is covered by the node-env opentype test and the e2e spec.)
 */

// 10px per char advance, 8px ascent => every glyph position is exactly predictable.
// No ink reaches past the advance, so lines align by their advance width; bold
// is faked by a grown outline wherever the font fakes it.
export const fakeMeasurer: TextMeasure = {
  measureWidth: (_item, text) => text.length * 10,
  measureInkWidth: () => 0,
  // The ink of a row of glyph boxes: from the pen to the advance, 8px up and 2px down.
  measureInk: (_item, text) => ({ left: 0, right: text.length * 10, ascent: text ? 8 : 0, descent: text ? 2 : 0 }),
  measureInkLeft: () => 0,
  syntheticBoldAdvance: () => 0,
  drawsBoldAsRegular: () => false,
  firstBaseline: () => 8,
};

// Each non-space glyph is a 10x10 box whose path encodes the pen position so tests
// can read placement straight out of the `d` attribute.
export const fakeOutlineFont: OutlineFont = {
  unitsPerEm: 1000,
  glyphPath: (ch: string | number, _size: number, penX: number, baselineY: number) =>
    ch === ' ' ? null : `M${penX} ${baselineY}h10v-10h-10Z`,
  // Draws every character with its own glyph, and has a glyph for each.
  substitutions: () => null,
  hasGlyph: () => true,
};

export const fakeOutlineProvider: FontOutlineProvider = {
  getOutlineFont: () => ({ ok: true, font: fakeOutlineFont }),
};

// Models a system font (Arial) or an unparseable face: no outline available.
export const nullOutlineProvider: FontOutlineProvider = {
  getOutlineFont: () => ({ ok: false, reason: 'system-font' }),
};

export const fakeRasterizer: NodeRasterizer = {
  rasterizeGenerator: () => 'data:image/png;base64,STUB',
};

export function makeSvgDeps(overrides: Partial<SvgExportDeps> = {}): SvgExportDeps {
  return {
    fontOutlines: fakeOutlineProvider,
    measurer: fakeMeasurer,
    rasterizer: fakeRasterizer,
    ...overrides,
  };
}
