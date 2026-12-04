import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTextItem } from '../document/documentDefaults';
import type { TextCanvasItem } from '../document/documentTypes';
import { loadBundledFontBytes } from '../../test/bundledFonts';
import { registerTestFont } from '../../test/registerTestFont';

// The canvas also loads the text shaper: a text that draws its outline from
// the fonts' contours (an outline, faked bold, a see-through fill) reads its
// font files, and every file read waits for HarfBuzz. Here HarfBuzz cannot be
// loaded, as when the network is down.
const shaper = vi.hoisted(() => ({ loads: 0 }));
vi.mock(import('./shaper'), async (importOriginal) => ({
  ...(await importOriginal<typeof import('./shaper')>()),
  loadShaper: async () => {
    shaper.loads += 1;
    throw new Error('offline');
  },
}));

// The test canvas cannot measure text; the fake measurer stands in.
vi.mock(import('./canvasTextMeasurer'), async () => {
  const { fakeMeasurer } = await import('../../test/svgExportFakes');
  return { canvasTextMeasure: () => fakeMeasurer };
});

import { _resetFontOutlines, fontOutlinesSettled } from './fontOutlines';
import { peekFontOutlines, requestFontOutlines, textOutlineShapes, wantsVectorOutline } from './vectorTextOutline';

beforeEach(() => {
  _resetFontOutlines();
  shaper.loads = 0;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  // A regular file only, so that bold is faked.
  registerTestFont('Barlow', { sourceName: 'Barlow-Regular.ttf' }, { bytes: loadBundledFontBytes('Barlow-Regular.ttf') });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a text on the canvas that wants its outline from the contours, while the shaper cannot load', () => {
  const item: TextCanvasItem = createTextItem({
    id: 'layer',
    text: 'Outlined',
    fontFamily: 'Barlow',
    fontSize: 64,
    fontWeight: 'bold',
    fill: '#ffffff00',
    stroke: '#ff0000ff',
    strokeWidth: 4,
  });

  it("keeps the browser's outline, asks for the shaper once, and the read settles without an error", async () => {
    expect(wantsVectorOutline(item)).toBe(true);
    requestFontOutlines(item);
    await expect(fontOutlinesSettled()).resolves.toBe(true);

    const fonts = peekFontOutlines(item);
    expect(fonts?.getOutlineFont(item)).toEqual({ ok: false, reason: 'shaper-unavailable', fontFamily: 'Barlow' });
    // No contours: the text is drawn with the browser's outline (textRasterTexture's BROWSER_OUTLINE).
    expect(textOutlineShapes(item, fonts!)).toBeNull();

    // Every redraw asks again; the canvas never loads the shaper again, so nothing loops.
    for (let redraw = 0; redraw < 5; redraw += 1) requestFontOutlines(item);
    await expect(fontOutlinesSettled()).resolves.toBe(false);
    expect(shaper.loads).toBe(1);
  });
});
