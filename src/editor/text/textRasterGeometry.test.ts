import { describe, expect, it } from 'vitest';

import { createTextItem } from '../document/documentDefaults';
import type { TextCanvasItem } from '../document/documentTypes';
import { getRenderBox } from '../geometry/renderBox';
import { fakeMeasurer } from '../../test/svgExportFakes';
import { layoutText } from './layoutText';
import { TEXT_RASTER_MAX_TEXELS, textLinePen, textRasterGeometry, textRunFrame } from './textRasterGeometry';
import { textRasterInput } from './textRasterInput';
import type { TextRasterContent, TextRasterGlyphRun, TextRasterSettings } from './textRasterTypes';

const RASTER: TextRasterSettings = { requestedResolution: 1, maxSide: 8192, maxTexels: TEXT_RASTER_MAX_TEXELS };

function contentOf(overrides: Partial<TextCanvasItem>): TextRasterContent {
  const item = createTextItem(overrides);
  return textRasterInput(item, layoutText(item, getRenderBox(item), fakeMeasurer), fakeMeasurer, { kind: 'browser' });
}

/** A run of one line whose ink is `width` by `height` px, placed at (0, 0), and content of it alone. */
function runOf(width: number, height: number, overrides: Partial<TextRasterGlyphRun> = {}): TextRasterGlyphRun {
  return {
    font: '10px sans-serif',
    left: 0,
    snapLeft: false,
    top: 0,
    baselineShift: 0,
    room: 0,
    strokeRoom: null,
    baseline: 8,
    lineHeight: 10,
    lines: [{ index: 0, offset: 0, draws: [{ text: 'x', advance: 0 }] }],
    ink: { x: 0, y: 0, width, height },
    paint: { kind: 'solid', color: { rgb: '#000000', alpha: 1 } },
    ...overrides,
  };
}

function bare(width: number, height: number, run: Partial<TextRasterGlyphRun> = {}): TextRasterContent {
  return {
    runs: [runOf(width, height, run)],
    decorations: [],
    stroke: null,
    shadow: null,
    shadowCast: 'glyphs',
    ink: { x: 0, y: 0, width, height },
    texture: null,
  };
}

/** A pseudo-random number generator, the same numbers every run. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

describe('textRasterGeometry', () => {
  it('is null where there is nothing to draw', () => {
    expect(textRasterGeometry(contentOf({ text: '' }), RASTER)).toBeNull();
  });

  it("starts where the texture of the first run starts when the ink fits in it, sides in whole blocks of 16", () => {
    // Ink from 2 px into the texture: inside it, with the spare texel.
    const content = bare(200, 40, { ink: { x: 2, y: 2, width: 200, height: 40 }, top: 3.3, baselineShift: 1.37 });
    for (const resolution of [1, 1.25, 1.875, 3]) {
      const geometry = textRasterGeometry(content, { ...RASTER, requestedResolution: resolution });
      const frame = textRunFrame(content.runs[0], resolution, null);
      expect(geometry?.anchor).toEqual({ x: 0, y: 0 });
      expect(geometry?.origin.x).toBe(frame.x);
      expect(geometry?.origin.y).toBe(frame.y);
      expect((geometry?.width ?? 1) % 16).toBe(0);
      expect((geometry?.height ?? 1) % 16).toBe(0);
    }
  });

  it("holds the texture, as `textureQuad`, so that a sprite can show exactly that quad", () => {
    const geometry = textRasterGeometry(contentOf({ text: 'ab', align: 'center', width: 300 }), { ...RASTER, requestedResolution: 1.5 });
    const quad = geometry?.textureQuad;
    expect(quad).not.toBeNull();
    // Centred plain text: the texture is as wide as the box's content.
    expect(quad?.width).toBeGreaterThanOrEqual(Math.ceil(300 * 0.9 * 1.5) - 2);
    expect((quad?.x ?? 0) + (quad?.width ?? 0)).toBeLessThanOrEqual(geometry?.width ?? 0);
    expect(textRasterGeometry(contentOf({ text: 'a<b>b</b>' }), RASTER)?.textureQuad).toBeNull();
  });

  it('grows up and left in whole blocks of 16 for an outline or a shadow, keeping the first run on its texels', () => {
    const raster = { ...RASTER, requestedResolution: 2 };
    const inside = { x: 2, y: 2, width: 100, height: 40 };
    const plain = bare(100, 40, { ink: inside });
    // The browser's outline grows the run's ink by half its width (`textRasterInput`).
    const outlined: TextRasterContent = {
      ...plain,
      runs: [runOf(100, 40, { ink: { x: -8, y: -8, width: 120, height: 60 }, strokeRoom: 12 })],
      stroke: { width: 20, rgb: '#000000', alpha: 1, outline: { kind: 'browser' } },
    };
    const shadowed: TextRasterContent = {
      ...plain,
      shadow: { color: { rgb: '#000000', alpha: 1 }, offsetX: -30, offsetY: -30, blur: 10 },
    };
    expect(textRasterGeometry(plain, raster)?.anchor).toEqual({ x: 0, y: 0 });
    for (const content of [outlined, shadowed]) {
      const geometry = textRasterGeometry(content, raster);
      expect(geometry?.anchor.x).toBeGreaterThan(0);
      expect(geometry?.anchor.y).toBeGreaterThan(0);
      expect((geometry?.anchor.x ?? 1) % 16).toBe(0);
      expect((geometry?.anchor.y ?? 1) % 16).toBe(0);
      // The first run's texture is where it is without them, on the item's texel grid.
      const frame = textRunFrame(content.runs[0], 2, null);
      expect(((geometry?.origin.x ?? 0) * 2 + (geometry?.anchor.x ?? 0))).toBeCloseTo(frame.x * 2, 9);
    }
  });

  it('keeps the canvas origin a whole number of texels from the line box top plus the snapped baseline shift, also under a cap', () => {
    const content = bare(3000, 400, { top: 3.3, baselineShift: 1.37 });
    const geometry = textRasterGeometry(content, { requestedResolution: 6, maxSide: 8192, maxTexels: TEXT_RASTER_MAX_TEXELS });
    expect(geometry?.capped).toBe('side');
    const r = geometry?.resolution ?? 1;
    const run = content.runs[0];
    const texels = ((geometry?.origin.y ?? 0) - run.top) * r - Math.round(run.baselineShift * r);
    expect(Math.abs(texels - Math.round(texels))).toBeLessThan(1e-6);
  });

  it('holds the glyphs where they are drawn, the baseline remainder included, with a texel to spare', () => {
    // The texture moves by the shift rounded to whole texels (0 here); the
    // glyphs are drawn 0.4 px higher, so their ink starts 0.6 px into it.
    const content = bare(200, 40, { ink: { x: 2, y: 1, width: 200, height: 40 }, baselineShift: -0.4 });
    const run = content.runs[0];
    const geometry = textRasterGeometry(content, RASTER);
    const inkTop = run.top + run.baselineShift + (run.ink?.y ?? 0);
    expect(geometry?.origin.y).toBeLessThanOrEqual(inkTop - 1);
  });

  it("puts the glyphs on the layout's baseline, not the texture's whole-texel one (decision 10)", () => {
    const content = bare(200, 40, { top: 3.3, baselineShift: 1.37, baseline: 30.5 });
    const run = content.runs[0];
    for (const resolution of [1, 1.25, 1.875, 2.5, 6]) {
      for (const strokeWidth of [null, 6]) {
        const frame = textRunFrame(run, resolution, strokeWidth);
        const pen = textLinePen(run, run.lines[0], frame);
        // The texture moved by whole texels; the pen takes the rest back.
        expect(frame.shift * resolution).toBeCloseTo(Math.round(run.baselineShift * resolution), 9);
        // An outline's texture starts half the outline back, and its pen half the outline in.
        expect(frame.y + pen.y).toBeCloseTo(run.top + run.baseline, 9);
      }
    }
  });

  it("names the cap that lowered the resolution: the side's or the area's", () => {
    // Long and thin: the side binds first.
    const side = textRasterGeometry(bare(5000, 10), { requestedResolution: 4, maxSide: 8192, maxTexels: TEXT_RASTER_MAX_TEXELS });
    expect(side?.capped).toBe('side');
    expect(side?.width).toBeLessThanOrEqual(8192 - 256);
    // Square: the area binds first.
    const area = textRasterGeometry(bare(3000, 3000), { requestedResolution: 4, maxSide: 16384, maxTexels: TEXT_RASTER_MAX_TEXELS });
    expect(area?.capped).toBe('area');
    expect((area?.width ?? 0) * (area?.height ?? 0)).toBeLessThanOrEqual(TEXT_RASTER_MAX_TEXELS);
    // Neither: the request stands.
    expect(textRasterGeometry(bare(300, 100), { ...RASTER, requestedResolution: 3 })).toMatchObject({ capped: null, resolution: 3 });
  });

  it('never passes either cap, whatever the extent and the request (property test)', () => {
    const next = random(20261204);
    for (let index = 0; index < 500; index += 1) {
      const width = 1 + next() * 20000;
      const height = 1 + next() * 4000;
      const maxSide = [2048, 4096, 8192, 16384][Math.floor(next() * 4)];
      const maxTexels = [TEXT_RASTER_MAX_TEXELS, 4_000_000, 1_000_000][Math.floor(next() * 3)];
      const content = bare(width, height);
      const strokes = next() < 0.5;
      const withExtras: TextRasterContent = {
        ...content,
        runs: [runOf(width, height, { room: next() * 50, baselineShift: next() * 4 - 2, left: next() * 7, top: next() * 7 })],
        stroke: strokes ? { width: 1 + next() * 30, rgb: '#000000', alpha: 1, outline: { kind: 'browser' } } : null,
        shadow: next() < 0.5 ? { color: { rgb: '#000000', alpha: 0.5 }, offsetX: next() * 40 - 20, offsetY: next() * 40 - 20, blur: next() * 30 } : null,
        texture: next() < 0.5 ? { width: width * next(), height: height * next() } : null,
      };
      const requestedResolution = 0.5 + next() * 8;
      const geometry = textRasterGeometry(withExtras, { requestedResolution, maxSide, maxTexels });
      expect(geometry).not.toBeNull();
      if (!geometry) continue;
      expect(geometry.width).toBeLessThanOrEqual(maxSide - 256);
      expect(geometry.height).toBeLessThanOrEqual(maxSide - 256);
      expect(geometry.width * geometry.height).toBeLessThanOrEqual(maxTexels);
      expect(geometry.resolution).toBeLessThanOrEqual(requestedResolution);
      expect(geometry.width % 16).toBe(0);
      expect(geometry.height % 16).toBe(0);
    }
  });

  it('keeps a transparent texel past the ink on every side', () => {
    const geometry = textRasterGeometry(bare(100, 20), { ...RASTER, requestedResolution: 1 });
    // The ink is 0 to 100 across from the anchor: one block up and left for the spare texel.
    expect(geometry?.anchor).toEqual({ x: 16, y: 16 });
    expect(geometry?.width).toBeGreaterThanOrEqual(16 + 100 + 1);
  });
});
