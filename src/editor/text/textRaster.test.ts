import { describe, expect, it } from 'vitest';

import { createTextItem } from '../document/documentDefaults';
import type { TextCanvasItem } from '../document/documentTypes';
import { getRenderBox } from '../geometry/renderBox';
import { FakeCanvasGradient } from '../../test/fakeCanvasContext';
import { createRasterRecording, eventsNamed } from '../../test/rasterRecorder';
import type { RasterEvent } from '../../test/rasterRecorder';
import { fakeMeasurer } from '../../test/svgExportFakes';
import { layoutText } from './layoutText';
import { rasterCss, rasteriseText, rasteriseTextLayers } from './textRaster';
import { TEXT_RASTER_MAX_TEXELS, textLinePen, textRasterGeometry, textRunFrame } from './textRasterGeometry';
import { textRasterInput } from './textRasterInput';
import type { TextRasterContent, TextRasterContext, TextRasterOutline, TextRasterSettings } from './textRasterTypes';
import type { TextOutlineShape } from './types';

// A real context is a TextRasterContext: the compiler checks it here.
const _check: TextRasterContext | null = document.createElement('canvas').getContext('2d');
void _check;

const box = { x: 0, y: 0, width: 300, height: 120 };
const BROWSER: TextRasterOutline = { kind: 'browser' };

function contentOf(overrides: Partial<TextCanvasItem>, outline: TextRasterOutline = BROWSER): TextRasterContent {
  const item = createTextItem({ ...box, ...overrides });
  return textRasterInput(item, layoutText(item, getRenderBox(item), fakeMeasurer), fakeMeasurer, outline);
}

function raster(requestedResolution: number): TextRasterSettings {
  return { requestedResolution, maxSide: 8192, maxTexels: TEXT_RASTER_MAX_TEXELS };
}

const SHADOW = { color: '#11223380', opacity: 1, blur: 3, offsetX: 2.5, offsetY: 4 };
const SHAPE: TextOutlineShape = {
  d: 'M0 0L10 0L10 10Z',
  unsmearedD: 'M0 0L10 0L10 10Z',
  bold: { kind: 'stroke', width: 1 },
  area: { x: -50, y: -50, width: 400, height: 220 },
};

const FIXTURES: Array<{ name: string; content: TextRasterContent; resolution: number }> = [
  { name: 'plain', content: contentOf({ text: 'Hello world' }), resolution: 1 },
  { name: 'wrapped, centred, letter-spaced', content: contentOf({ text: 'one two three four', align: 'center', letterSpacing: 2 }), resolution: 1.875 },
  { name: 'outlined', content: contentOf({ text: 'Outline', stroke: '#ff000080', strokeWidth: 6 }), resolution: 1.25 },
  { name: 'shadowed', content: contentOf({ text: 'Shadow', shadow: SHADOW }), resolution: 3.125 },
  { name: 'unblurred shadow', content: contentOf({ text: 'Shadow', shadow: { ...SHADOW, blur: 0 } }), resolution: 1.375 },
  { name: 'tagged, decorated', content: contentOf({ text: 'a <b>b</b> <u>c</u>', strikethrough: true, stroke: '#000000', strokeWidth: 2 }), resolution: 2 },
  {
    name: 'contour outline with a shadow',
    content: contentOf({ text: 'Bold', stroke: '#00ff00', strokeWidth: 4, shadow: SHADOW }, { kind: 'contours', shapes: [SHAPE] }),
    resolution: 1.5,
  },
];

const on = (events: RasterEvent[], canvas: number) => events.filter((event) => event.canvas === canvas);
const draws = (events: RasterEvent[]) =>
  events.filter((event) => ['fillText', 'strokeText', 'fillRect', 'strokeRect', 'fill', 'stroke', 'drawImage'].includes(event.name));

describe('rasterCss', () => {
  it.each([
    [{ rgb: '#ff0000', alpha: 1 }, 'solid', '#ff0000ff'],
    [{ rgb: '#ff0000', alpha: 0.5 }, 'solid', '#ff000080'],
    [{ rgb: '#FF0000', alpha: 128 / 255 }, 'solid', '#ff000080'],
    [{ rgb: '#00ff00', alpha: 0 }, 'solid', '#00ff0000'],
    [{ rgb: '#123456', alpha: 1 }, 'stop', '#123456'],
    [{ rgb: '#123456', alpha: 64 / 255 }, 'stop', '#12345640'],
    [{ rgb: 'red', alpha: 0.5 }, 'solid', 'red'],
  ] as const)('writes %o as a %s paint: %s', (color, use, expected) => {
    expect(rasterCss(color, use)).toBe(expected);
  });
});

describe('rasteriseText', () => {
  it.each(FIXTURES)('returns the geometry textRasterGeometry computes: $name', ({ content, resolution }) => {
    const recording = createRasterRecording();
    expect(rasteriseText(content, raster(resolution), recording.context, recording.env)).toEqual(
      textRasterGeometry(content, raster(resolution)),
    );
  });

  it.each(FIXTURES)('never measures, sizes the canvas before drawing, and gives back every working canvas: $name', ({ content, resolution }) => {
    // The recording context throws on measureText.
    const recording = createRasterRecording();
    const geometry = rasteriseText(content, raster(resolution), recording.context, recording.env);
    const main = on(recording.events, 0);
    const firstDraw = main.findIndex((event) => draws([event]).length > 0 || event.name === 'clearRect');
    const sizes = main.filter((event) => event.name.startsWith('canvas.'));
    expect(sizes.map((event) => event.args[0])).toEqual([geometry?.width, geometry?.height]);
    expect(main.lastIndexOf(sizes[sizes.length - 1])).toBeLessThan(firstDraw);
    expect(recording.liveScratch()).toBe(0);
  });

  it('assigns no size to a canvas that already has it', () => {
    const { content, resolution } = FIXTURES[1];
    const geometry = textRasterGeometry(content, raster(resolution));
    const recording = createRasterRecording(geometry?.width, geometry?.height);
    rasteriseText(content, raster(resolution), recording.context, recording.env);
    expect(on(recording.events, 0).filter((event) => event.name.startsWith('canvas.'))).toEqual([]);
  });

  it('draws nothing and returns null for empty text', () => {
    const recording = createRasterRecording();
    expect(rasteriseText(contentOf({ text: '' }), raster(1), recording.context, recording.env)).toBeNull();
    expect(recording.events).toEqual([]);
  });

  it('sets every state property it relies on', () => {
    const recording = createRasterRecording();
    rasteriseText(FIXTURES[0].content, raster(1), recording.context, recording.env);
    const set = (name: string) => eventsNamed(on(recording.events, 0), name).map((event) => event.args[0]);
    expect(set('textBaseline')).toContain('alphabetic');
    expect(set('letterSpacing')).toContain('0px');
    expect(set('lineJoin')).toContain('round');
    expect(set('lineCap')).toContain('round');
    expect(set('miterLimit')).toContain(10);
  });

  it("fills each line at Pixi's pen in px of the run's texture, under the resolution and whole texels", () => {
    const { content, resolution } = FIXTURES[1];
    const recording = createRasterRecording();
    const geometry = rasteriseText(content, raster(resolution), recording.context, recording.env);
    const run = content.runs[0];
    const frame = textRunFrame(run, resolution, null);
    const texts = eventsNamed(on(recording.events, 0), 'fillText');
    const expected = run.lines.flatMap((line) => {
      const pen = textLinePen(run, line, frame);
      let x = pen.x;
      return line.draws.map((draw) => {
        const at = [draw.text, x, pen.y];
        x += draw.advance;
        return at;
      });
    });
    expect(texts.map((event) => event.args)).toEqual(expected);
    for (const event of texts) {
      expect(event.transform).toEqual([resolution, 0, 0, resolution, geometry?.anchor.x, geometry?.anchor.y]);
    }
  });

  it("puts each tagged line on the texel its exact layout top rounds to, never stepping from a rounded line", () => {
    // A line height of 34.72 px is 43.4 texels at 1.25: stepping a rounded
    // 43 texels a line from the first would be a texel off by the fourth.
    const content = contentOf({ text: '<b>one</b>\n<b>two</b>\n<b>three</b>\n<b>four</b>', fontSize: 31, lineHeight: 1.12, height: 200 });
    const resolution = 1.25;
    const recording = createRasterRecording();
    const geometry = rasteriseText(content, raster(resolution), recording.context, recording.env);
    const texts = eventsNamed(on(recording.events, 0), 'fillText');
    expect(texts).toHaveLength(4);
    const step = content.runs[1].top - content.runs[0].top;
    expect(step * resolution).toBeCloseTo(43.4, 9);
    const first = textRunFrame(content.runs[0], resolution, null).y * resolution;
    const tops = texts.map((event) => event.transform[5] - (geometry?.anchor.y ?? 0));
    content.runs.forEach((run, index) => {
      expect(run.top - content.runs[0].top).toBeCloseTo(index * step, 9);
      // From the exact top of its own line.
      expect(tops[index]).toBe(Math.round(textRunFrame(run, resolution, null).y * resolution - first));
    });
    // Its exact top is 130.2 texels below the first's; rounded steps would give 3 x 43 = 129.
    expect(tops[3]).toBe(130);
    expect(tops[3]).not.toBe(3 * Math.round(step * resolution));
  });

  it('draws decorations and contours in px of the item, without the baseline shift, and glyphs in their texture', () => {
    for (const { content, resolution } of [FIXTURES[5], FIXTURES[6]]) {
      const recording = createRasterRecording();
      const geometry = rasteriseText(content, raster(resolution), recording.context, recording.env);
      const r = geometry?.resolution ?? 1;
      const itemTransform = [r, 0, 0, r, -(geometry?.origin.x ?? 0) * r, -(geometry?.origin.y ?? 0) * r];
      const inItem = recording.events.filter((event) => ['fillRect', 'strokeRect', 'stroke'].includes(event.name) && event.transform[0] !== 1);
      expect(inItem.length).toBeGreaterThan(0);
      for (const event of inItem) {
        event.transform.forEach((value, index) => expect(value).toBeCloseTo(itemTransform[index], 9));
      }
      for (const event of eventsNamed(recording.events, 'fillText')) {
        // Whole texels: the glyphs keep the fractions of a texel of today's texture.
        expect(Number.isInteger(event.transform[4])).toBe(true);
        expect(Number.isInteger(event.transform[5])).toBe(true);
      }
    }
  });

  it('strokes the outline opaque on a working canvas, and lays it under the fills once, with its alpha', () => {
    const { content, resolution } = FIXTURES[2];
    const recording = createRasterRecording();
    rasteriseText(content, raster(resolution), recording.context, recording.env);
    const layer = on(recording.events, 1);
    expect(eventsNamed(layer, 'strokeText').length).toBeGreaterThan(0);
    expect(eventsNamed(layer, 'strokeStyle').map((event) => event.args[0])).toEqual(['#ff0000ff']);
    expect(eventsNamed(layer, 'lineWidth').map((event) => event.args[0])).toContain(6);

    const main = on(recording.events, 0);
    const composite = main.findIndex((event) => event.name === 'drawImage');
    const alpha = main.slice(0, composite).filter((event) => event.name === 'globalAlpha').pop();
    expect(alpha?.args[0]).toBeCloseTo(128 / 255);
    expect(main.findIndex((event) => event.name === 'fillText')).toBeGreaterThan(composite);
    // Stroked in the outline's own texture, as Pixi's outline text is.
    const run = content.runs[0];
    const frame = textRunFrame(run, resolution, 6);
    expect(eventsNamed(layer, 'strokeText')[0].args).toEqual([run.lines[0].draws[0].text, ...Object.values(textLinePen(run, run.lines[0], frame))]);
    expect(recording.peakScratch()).toBe(1);
  });

  it('casts the blurred shadow of plain text from the glyphs, one cast per draw, opaque, then fades it once', () => {
    const { content, resolution } = FIXTURES[3];
    expect(content.shadowCast).toBe('glyphs');
    const recording = createRasterRecording();
    const geometry = rasteriseText(content, raster(resolution), recording.context, recording.env);
    const away = (geometry?.width ?? 0) * 2 + 64;
    const layer = on(recording.events, 1);
    const set = (name: string) => eventsNamed(layer, name).map((event) => event.args[0]);
    // Opaque casts, the shadow set on the shadow's own canvas.
    expect(set('shadowColor')).toEqual(['rgba(0, 0, 0, 0)', '#112233ff']);
    expect(set('shadowBlur').pop()).toBe(3 * resolution);
    expect(set('shadowOffsetX').pop()).toBe(2.5 * resolution + away);
    expect(set('shadowOffsetY').pop()).toBe(4 * resolution);
    // Every glyph draw casts, drawn off the canvas, where the main canvas draws it.
    const main = on(recording.events, 0);
    const casts = eventsNamed(layer, 'fillText');
    const fills = eventsNamed(main, 'fillText');
    expect(casts.map((event) => event.args)).toEqual(fills.map((event) => event.args));
    for (const [index, cast] of casts.entries()) {
      expect(cast.transform).toEqual([...fills[index].transform.slice(0, 4), fills[index].transform[4] - away, fills[index].transform[5]]);
    }
    expect(eventsNamed(layer, 'drawImage')).toEqual([]);
    // Laid onto the main canvas once, without a shadow, at the shadow's alpha.
    const [composite] = eventsNamed(main, 'drawImage');
    expect(composite.args.slice(1)).toEqual([0, 0]);
    expect(eventsNamed(main.slice(0, main.indexOf(composite)), 'globalAlpha').pop()?.args[0]).toBeCloseTo(128 / 255);
    expect(eventsNamed(main, 'shadowBlur').every((event) => event.args[0] === 0)).toBe(true);
    expect(recording.peakScratch()).toBe(1);
  });

  it('casts the outline of plain text from the browser stroke, also where the outline is drawn from contours', () => {
    const { content, resolution } = FIXTURES[6];
    expect(content.shadowCast).toBe('glyphs');
    const recording = createRasterRecording();
    rasteriseText(content, raster(resolution), recording.context, recording.env);
    // Canvases: 1 the outline layer, 2 and 3 its contour work, 4 the shadow.
    const shadowLayer = on(recording.events, 4);
    const run = content.runs[0];
    const frame = textRunFrame(run, resolution, 4);
    expect(eventsNamed(shadowLayer, 'strokeText')[0].args).toEqual([run.lines[0].draws[0].text, ...Object.values(textLinePen(run, run.lines[0], frame))]);
    expect(eventsNamed(shadowLayer, 'drawImage')).toEqual([]);
    expect(eventsNamed(shadowLayer, 'fillText').length).toBe(run.lines.flatMap((line) => line.draws).length);
  });

  it('casts the blurred shadow of tagged and decorated text once, from a silhouette of all of the ink, faded by its alpha', () => {
    const tagged = contentOf({ text: 'a <b>b</b>', underline: true, shadow: SHADOW });
    expect(tagged.shadowCast).toBe('silhouette');
    for (const content of [tagged, { ...FIXTURES[3].content, shadowCast: 'silhouette' as const }]) {
      const resolution = 3.125;
      const recording = createRasterRecording();
      const geometry = rasteriseText(content, raster(resolution), recording.context, recording.env);
      const silhouette = on(recording.events, 1);
      expect(eventsNamed(silhouette, 'fillStyle').every((event) => event.args[0] === '#000000')).toBe(true);
      expect(eventsNamed(silhouette, 'fillText').length).toBe(eventsNamed(on(recording.events, 0), 'fillText').length);
      expect(eventsNamed(silhouette, 'fillRect').length).toBe(content.decorations.length);
      expect(eventsNamed(silhouette, 'shadowBlur').every((event) => event.args[0] === 0)).toBe(true);

      const main = on(recording.events, 0);
      const [cast] = eventsNamed(main, 'drawImage');
      const before = main.slice(0, main.indexOf(cast));
      const last = (name: string) => eventsNamed(before, name).pop()?.args[0];
      const away = (geometry?.width ?? 0) * 2 + 64;
      expect(cast.args.slice(1)).toEqual([-away, 0]);
      expect(last('shadowColor')).toBe('#112233ff');
      expect(last('shadowBlur')).toBe(3 * resolution);
      expect(last('shadowOffsetX')).toBe(2.5 * resolution + away);
      expect(last('shadowOffsetY')).toBe(4 * resolution);
      expect(last('globalAlpha')).toBeCloseTo(128 / 255);
      // The fills are drawn without a shadow.
      const fill = main.findIndex((event) => event.name === 'fillText');
      expect(eventsNamed(main.slice(0, fill), 'shadowColor').pop()?.args[0]).toBe('rgba(0, 0, 0, 0)');
      expect(recording.peakScratch()).toBe(1);
    }
  });

  it('draws an unblurred shadow as the ink again, moved by the offset, in its colour, faded by its alpha', () => {
    const { content, resolution } = FIXTURES[4];
    const recording = createRasterRecording();
    const geometry = rasteriseText(content, raster(resolution), recording.context, recording.env);
    const layer = on(recording.events, 1);
    const [moved] = eventsNamed(layer, 'fillText');
    expect(moved.transform[4]).toBeCloseTo((geometry?.anchor.x ?? 0) + 2.5 * resolution, 9);
    expect(moved.transform[5]).toBeCloseTo((geometry?.anchor.y ?? 0) + 4 * resolution, 9);
    expect(eventsNamed(layer, 'globalCompositeOperation').pop()?.args[0]).toBe('source-in');
    expect(eventsNamed(layer, 'fillRect')[0].args).toEqual([0, 0, geometry?.width, geometry?.height]);
    const main = on(recording.events, 0);
    const [composite] = eventsNamed(main, 'drawImage');
    expect(eventsNamed(main.slice(0, main.indexOf(composite)), 'globalAlpha').pop()?.args[0]).toBeCloseTo(128 / 255);
    expect(eventsNamed(main, 'shadowBlur').every((event) => event.args[0] === 0)).toBe(true);
  });

  it.each(FIXTURES)('never asks for a working canvas larger than the canvas it serves, which the area cap bounds: $name', ({ content, resolution }) => {
    // The cap is per canvas (TEXT_RASTER_MAX_TEXELS, no factor for the canvases alive at once): it holds
    // for every working canvas only because none is larger than the main one.
    const recording = createRasterRecording();
    const tight = { requestedResolution: resolution * 40, maxSide: 16384, maxTexels: 2_000_000 };
    const geometry = rasteriseText(content, tight, recording.context, recording.env);
    expect(geometry?.capped).not.toBeNull();
    expect(recording.scratchSizes.length).toBeGreaterThanOrEqual(content.stroke || content.shadow ? 1 : 0);
    for (const size of recording.scratchSizes) {
      expect(size.width).toBeLessThanOrEqual(geometry?.width ?? 0);
      expect(size.height).toBeLessThanOrEqual(geometry?.height ?? 0);
      expect(size.width * size.height).toBeLessThanOrEqual(tight.maxTexels);
    }
    expect((geometry?.width ?? 0) * (geometry?.height ?? 0)).toBeLessThanOrEqual(tight.maxTexels);
  });

  it('draws the contour outline with its own two working canvases, at most three alive, all given back', () => {
    const { content, resolution } = FIXTURES[6];
    const recording = createRasterRecording();
    rasteriseText(content, raster(resolution), recording.context, recording.env);
    expect(recording.peakScratch()).toBe(3);
    expect(recording.liveScratch()).toBe(0);
    // Path data through the env, stroked on the piece canvas (2); the inside (3) is cut out of it.
    expect(eventsNamed(on(recording.events, 2), 'stroke').map((event) => event.args[0])).toEqual([{ d: SHAPE.d }]);
    expect(eventsNamed(on(recording.events, 3), 'fill').length).toBe(1);
    // The outline layer takes nothing from the browser's strokeText; only the shadow casts from it (canvas 4).
    expect(eventsNamed(recording.events, 'strokeText').every((event) => event.canvas === 4)).toBe(true);
  });

  it('casts the shadow from all of the ink on either route when only the shadow is drawn', () => {
    const { content, resolution } = FIXTURES[6];
    const draws = content.runs.flatMap((run) => run.lines.flatMap((line) => line.draws)).length;
    for (const shadowCast of ['glyphs', 'silhouette'] as const) {
      const recording = createRasterRecording();
      rasteriseTextLayers({ ...content, shadowCast }, raster(resolution), recording.context, recording.env, { shadow: true, stroke: false, fill: false });
      const main = on(recording.events, 0);
      expect(eventsNamed(main, 'fillText')).toEqual([]);
      expect(eventsNamed(main, 'drawImage').length).toBe(1);
      // The shadow's canvas (the fourth) has the outline and every fill: cast from
      // the browser stroke on the glyph route, the outline layer on the silhouette route.
      const layer = on(recording.events, 4);
      expect(eventsNamed(layer, 'fillText').length).toBe(draws);
      if (shadowCast === 'glyphs') expect(eventsNamed(layer, 'strokeText').length).toBe(draws);
      else expect(eventsNamed(layer, 'drawImage').length).toBe(1);
    }
  });

  it('writes glyph gradient stops opaque and decoration gradient stops with their alpha', () => {
    const content = contentOf({ text: 'Grad', underline: true, fill: '#ff000080', secondaryFill: '#0000ff40', gradientEnabled: true, gradientAngle: 90 });
    const recording = createRasterRecording();
    rasteriseText(content, raster(1), recording.context, recording.env);
    const gradients = eventsNamed(on(recording.events, 0), 'fillStyle')
      .map((event) => event.args[0])
      .filter((value): value is FakeCanvasGradient => value instanceof FakeCanvasGradient);
    expect(gradients.map((gradient) => gradient.stops)).toEqual([
      [[0, '#ff0000'], [1, '#0000ff']],
      [[0, '#ff000080'], [1, '#0000ff40']],
    ]);
  });
});
