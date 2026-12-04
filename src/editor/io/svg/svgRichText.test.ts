import { describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument, createTextItem } from '../../document/documentDefaults';
import type { TextCanvasItem } from '../../document/documentTypes';
import { registerTestFont } from '../../../test/registerTestFont';
import { fakeMeasurer, fakeOutlineFont, makeSvgDeps, fakeRasterizer } from '../../../test/svgExportFakes';
import { textDecorationLine } from '../../text/textDecoration';
import { documentToSvg } from './documentToSvg';
import { exportToSvg } from './exportToSvg';
import type { OutlineResult } from '../../text/types';

/**
 * Text with tags, as `svgText` writes it. That it looks like the canvas is proven
 * against a real browser in e2e; these tests pin down what is written.
 *
 * The fakes make every character 10 wide with its baseline 8 below the top of
 * its line, and write a glyph as `M<penX> <baselineY>h10v-10h-10Z`.
 */

const layer = (overrides: Partial<TextCanvasItem>) =>
  createTextItem({
    id: 'layer',
    fontSize: 20,
    lineHeight: 1,
    width: 400,
    height: 100,
    fill: '#ffffff',
    ...overrides,
  });

function exportLayer(
  overrides: Partial<TextCanvasItem>,
  getOutlineFont: (item: TextCanvasItem) => OutlineResult = () => ({ ok: true, font: fakeOutlineFont }),
) {
  return documentToSvg(
    { ...createDefaultProjectDocument(), nodes: [layer(overrides)] },
    makeSvgDeps({ fontOutlines: { getOutlineFont }, measurer: fakeMeasurer }),
  );
}

const pathTags = (svg: string) => svg.match(/<path [^>]*>/g) ?? [];
const penPositions = (tag: string) =>
  [...tag.matchAll(/M(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)h/g)].map((match) => [Number(match[1]), Number(match[2])]);

describe('text with tags exported to SVG', () => {
  it('writes one path per fragment, each with its run\'s colour, and none of the tags', () => {
    const { svg, warnings } = exportLayer({ text: 'ab<color=#f00>cd</color>\n<b>e</b>' });
    expect(warnings).toEqual([]);

    const tags = pathTags(svg);
    expect(tags).toHaveLength(3);
    expect(tags.map((tag) => tag.match(/fill="([^"]+)"/)?.[1])).toEqual(['#ffffff', '#ff0000', '#ffffff']);
    expect(tags.map(penPositions)).toEqual([
      [[0, 8], [10, 8]],
      [[20, 8], [30, 8]],
      [[0, 28]],
    ]);
  });

  it('runs a tagged gradient across the fragment\'s own box, on every line it is on', () => {
    const { svg } = exportLayer({
      text: 'ab <gradient start=#f00 end=#00f angle=90>cdef ghij</gradient>',
      width: 80,
    });

    // "ab cdef" fits 80 px; "ghij" wraps. Each fragment is 40 wide in a 20 px line box.
    const gradients = [...svg.matchAll(/<linearGradient id="([^"]+)"[^>]* x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"/g)].map(
      (match) => [match[1], ...match.slice(2).map(Number)],
    );
    expect(gradients.map(([, ...coordinates]) => coordinates)).toEqual([
      [30, 10, 70, 10],
      [0, 30, 40, 30],
    ]);
    const [first, second] = gradients.map(([id]) => id);
    expect(first).not.toBe(second);
    expect(pathTags(svg).map((tag) => tag.match(/fill="([^"]+)"/)?.[1])).toEqual([
      '#ffffff',
      `url(#${first})`,
      `url(#${second})`,
    ]);
  });

  it('runs a gradient without an angle from the top of the line box to its bottom', () => {
    const { svg } = exportLayer({ text: '<gradient start=#f00 end=#00f>ab</gradient>' });
    expect(svg).toMatch(/<linearGradient id="grad-\d+"[^>]* x1="10" y1="0" x2="10" y2="20">/);
  });

  it('defines the layer\'s own gradient once and fills every untagged fragment with it', () => {
    const { svg } = exportLayer({
      text: 'a<b>b</b>c',
      gradientEnabled: true,
      gradientAngle: 90,
      fill: '#ff0000',
      secondaryFill: '#0000ff',
    });
    expect(svg.match(/<linearGradient /g)).toHaveLength(1);
    const id = svg.match(/<linearGradient id="([^"]+)"/)?.[1];
    expect(pathTags(svg).map((tag) => tag.match(/fill="([^"]+)"/)?.[1])).toEqual([
      `url(#${id})`,
      `url(#${id})`,
      `url(#${id})`,
    ]);
  });

  describe('underline and strikethrough', () => {
    const rectTags = (svg: string) => svg.match(/<rect [^>]*>/g) ?? [];
    const attr = (tag: string | undefined, name: string) => tag?.match(new RegExp(` ${name}="([^"]+)"`))?.[1];
    const boxOf = (tag: string | undefined) => ['x', 'y', 'width', 'height'].map((name) => Number(attr(tag, name)));

    it('writes a rect under a <u> run and through an <s> run, in the run\'s colour', () => {
      const { svg } = exportLayer({ text: 'ab<u>cd</u> <color=#f00><s>ef</s></color>' });
      const under = textDecorationLine('underline', 20);
      const through = textDecorationLine('strikethrough', 20);

      const rects = rectTags(svg);
      expect(rects.map(boxOf)).toEqual([
        [20, 8 + under.offset, 20, under.thickness],
        [50, 8 + through.offset, 20, through.thickness],
      ]);
      expect(rects.map((tag) => attr(tag, 'fill'))).toEqual(['#ffffff', '#ff0000']);
      // The glyphs are written as without the lines.
      expect(pathTags(svg)).toHaveLength(3);
    });

    it('underlines every line of a layer that is underlined as a whole, tags or none', () => {
      const { svg } = exportLayer({ text: 'abc\nde', underline: true });
      const { offset } = textDecorationLine('underline', 20);
      expect(rectTags(svg).map(boxOf).map(([x, y, width]) => [x, y, width])).toEqual([
        [0, 8 + offset, 30],
        [0, 28 + offset, 20],
      ]);
      expect(pathTags(svg).map(penPositions)).toEqual([
        [[0, 8], [10, 8], [20, 8]],
        [[0, 28], [10, 28]],
      ]);
    });

    it('writes no rect for a layer without a line', () => {
      expect(rectTags(exportLayer({ text: 'ab<b>cd</b>' }).svg)).toEqual([]);
      expect(rectTags(exportLayer({ text: 'abcd' }).svg)).toEqual([]);
    });

    it('paints the line of a tagged gradient with a gradient across its fragment\'s box', () => {
      const { svg } = exportLayer({ text: '<u><gradient start=#f00 end=#00f angle=90>abcd</gradient></u>' });
      const [rect] = rectTags(svg);
      const id = attr(rect, 'fill')?.match(/^url\(#(.+)\)$/)?.[1];
      expect(id).toBeDefined();
      expect(svg).toMatch(new RegExp(`<linearGradient id="${id}"[^>]* x1="0" y1="10" x2="40" y2="10"`));
    });

    it('outlines the line as the glyphs are outlined, under every fill', () => {
      const { svg } = exportLayer({ text: 'ab', strikethrough: true, stroke: '#00ff00ff', strokeWidth: 4 });
      const [outline, fill] = rectTags(svg);
      expect(attr(outline, 'fill')).toBe('none');
      expect(attr(outline, 'stroke-width')).toBe('4');
      expect(attr(outline, 'stroke-linejoin')).toBe('round');
      expect(attr(fill, 'fill')).toBe('#ffffff');
      expect(boxOf(outline)).toEqual(boxOf(fill));
      const firstFilledGlyphs = pathTags(svg).find((tag) => attr(tag, 'fill') === '#ffffff') ?? '';
      expect(firstFilledGlyphs).not.toBe('');
      expect(svg.indexOf(outline ?? 'no outline')).toBeLessThan(svg.indexOf(firstFilledGlyphs));
    });
  });

  it('asks for the font of each run\'s own weight and style', () => {
    const asked: string[] = [];
    exportLayer({ text: 'a<b>b<i>c</i></b><i>d</i>' }, (item) => {
      asked.push(`${item.fontWeight} ${item.fontStyle}`);
      return { ok: true, font: fakeOutlineFont };
    });
    expect(asked).toEqual(['normal normal', 'bold normal', 'bold italic', 'normal italic']);
  });

  it('fakes bold for the runs whose font file lacks it, and only for those', () => {
    const { svg } = exportLayer({ text: 'a<b>b</b>' }, (item) => ({
      ok: true,
      font: fakeOutlineFont,
      ...(item.fontWeight === 'bold' ? { synthetic: { bold: true, italic: false } } : {}),
    }));
    expect(pathTags(svg).map((tag) => / stroke-width="/.test(tag))).toEqual([false, true]);
  });

  it('leaves the layer out, with one warning, when a run has no outline font', () => {
    const { svg, warnings } = exportLayer({ text: 'a<b>b</b><b><i>c</i></b>' }, (item) =>
      item.fontWeight === 'bold' ? { ok: false, reason: 'no-bytes' } : { ok: true, font: fakeOutlineFont },
    );
    expect(pathTags(svg)).toHaveLength(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ itemId: 'layer', reason: 'no-bytes' });
  });

  it('loads the font file of every run before exporting', async () => {
    const family = layer({}).fontFamily;
    registerTestFont(family, { sourceName: 'regular.ttf' });
    registerTestFont(family, { sourceName: 'bold.ttf', weight: '700' });
    registerTestFont(family, { sourceName: 'italic.ttf', style: 'italic' });
    const fetched = vi.fn(async (url: string) => ({ ok: false, url }));
    vi.stubGlobal('fetch', fetched);
    try {
      await exportToSvg(
        { ...createDefaultProjectDocument(), nodes: [layer({ text: 'a<b>b</b><i>c</i>' })] },
        { measurer: fakeMeasurer, rasterizer: fakeRasterizer },
      );
    } finally {
      vi.unstubAllGlobals();
    }
    expect(fetched.mock.calls.map(([url]) => url)).toEqual(['/fonts/regular.ttf', '/fonts/bold.ttf', '/fonts/italic.ttf']);
  });
});
