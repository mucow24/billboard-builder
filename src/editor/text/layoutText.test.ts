import { describe, expect, it } from 'vitest';

import { createTextItem } from '../document/documentDefaults';
import type { TextCanvasItem } from '../document/documentTypes';
import { fakeMeasurer } from '../../test/svgExportFakes';
import { layoutText } from './layoutText';
import type { TextMeasure } from './types';

// The fake measure: 10 px a character, the first baseline 8 px below the top
// of the first line box. Lines are 20 px apart.
const BOX = { width: 100, height: 100 };
const item = (overrides: Partial<TextCanvasItem>) =>
  createTextItem({ fontSize: 10, lineHeight: 2, padding: { top: 0, right: 0, bottom: 0, left: 0 }, ...overrides });

describe('layoutText', () => {
  it('lays out plain text as one fragment a line, with a blank line after a closing line break', () => {
    const layout = layoutText(item({ text: 'ab cd \n' }), BOX, fakeMeasurer);

    expect(layout.rule).toBe('plain');
    expect(layout.lines.map(({ left, top, baseline, width }) => ({ left, top, baseline, width }))).toEqual([
      { left: 0, top: 0, baseline: 8, width: 50 },
      { left: 0, top: 20, baseline: 28, width: 0 },
    ]);
    // The space the line ends in is not drawn.
    expect(layout.lines[0].fragments).toEqual([
      { text: 'ab cd', run: layout.runs[0], x: 0, width: 50, advance: 50 },
    ]);
    expect(layout.lines[1].fragments).toEqual([]);
    expect(layout.decorations).toEqual([]);
    // The box and the lines, grown by the font size.
    expect(layout.inkBounds).toEqual({ x: -10, y: -10, width: 120, height: 120 });
  });

  it('lays out tagged text in fragments, one a run, with their paints', () => {
    const layout = layoutText(item({ text: 'ab <color=#f00>cd</color>', align: 'right' }), BOX, fakeMeasurer);

    expect(layout.rule).toBe('tagged');
    const [line] = layout.lines;
    expect(line.left).toBe(50);
    expect(line.fragments.map(({ text, x, width, advance }) => ({ text, x, width, advance }))).toEqual([
      { text: 'ab ', x: 0, width: 30, advance: 30 },
      { text: 'cd', x: 30, width: 20, advance: 20 },
    ]);
    expect(line.fragments.map(({ run }) => run.paint)).toEqual([null, { kind: 'color', color: '#ff0000' }]);
  });

  it('lays out underlined text as tagged text, with the underline as a rectangle', () => {
    const layout = layoutText(item({ text: 'ab', underline: true }), BOX, fakeMeasurer);

    expect(layout.rule).toBe('tagged');
    expect(layout.decorations).toHaveLength(1);
    expect(layout.decorations[0]).toMatchObject({ kind: 'underline', x: 0, width: 20, paint: null });
  });

  it('aligns a plain line by its ink where that is wider, a tagged one by its advance', () => {
    const leaning: TextMeasure = { ...fakeMeasurer, measureInkWidth: (_item, text) => text.length * 10 + 4 };

    expect(layoutText(item({ text: 'ab', align: 'center' }), BOX, leaning).lines[0].left).toBe(38);
    expect(layoutText(item({ text: 'a<b>b</b>', align: 'center' }), BOX, leaning).lines[0].left).toBe(40);
  });

  it('gives the outline paint, and room for it around the ink', () => {
    const layout = layoutText(item({ text: 'ab', stroke: '#000000', strokeWidth: 4 }), BOX, fakeMeasurer);

    expect(layout.stroke).toMatchObject({ color: '#000000', width: 4 });
    expect(layout.inkRoom).toBe(12);
  });

  it('is plain data', () => {
    const layout = layoutText(
      item({ text: '<gradient start=#f00 end=#00f>ab</gradient> <u>cd</u>\nef', strikethrough: true }),
      BOX,
      fakeMeasurer,
    );

    expect(JSON.parse(JSON.stringify(layout))).toEqual(layout);
  });
});
