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

  it('aligns a line by its ink where that is wider, tagged or not', () => {
    const leaning: TextMeasure = { ...fakeMeasurer, measureInkWidth: (_item, text) => text.length * 10 + 4 };

    expect(layoutText(item({ text: 'ab', align: 'center' }), BOX, leaning).lines[0].left).toBe(38);
    expect(layoutText(item({ text: 'a<b>b</b>', align: 'center' }), BOX, leaning).lines[0].left).toBe(38);
    expect(layoutText(item({ text: 'ab', align: 'center', underline: true }), BOX, leaning).lines[0].left).toBe(38);
  });

  // Tags that change only the colour must not move a line: lay out random
  // texts with colour tags at random places, centred, and expect every line
  // where the same text without tags puts it.
  it('aligns random lines with colour tags where they are without', () => {
    // A font of boxes: advances by character, 10px for any other. A glyph's ink
    // starts 1px after its pen, a "W"'s at it, and an "f" leans 6px past its
    // advance; spaces have none. The ink of a text is the box around its glyphs'.
    const advances = new Map([
      ['f', 9],
      ['W', 18],
      ['-', 6],
      [' ', 5],
    ]);
    const advanceOf = (char: string) => advances.get(char) ?? 10;
    const inkOf = (text: string) => {
      let pen = 0;
      let left = Infinity;
      let right = -Infinity;
      for (const char of text) {
        if (char.trim().length > 0) {
          left = Math.min(left, pen + (char === 'W' ? 0 : 1));
          right = Math.max(right, pen + advanceOf(char) + (char === 'f' ? 6 : 0));
        }
        pen += advanceOf(char);
      }
      return left === Infinity ? { width: 0, left: 0 } : { width: right - left, left: -left };
    };
    const boxes: TextMeasure = {
      ...fakeMeasurer,
      measureWidth: (_item, text) => [...text].reduce((sum, char) => sum + advanceOf(char), 0),
      measureInkWidth: (_item, text) => inkOf(text).width,
      measureInkLeft: (_item, text) => inkOf(text).left,
    };

    let seed = 20261204;
    const random = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const pick = <T,>(values: readonly T[]) => values[Math.floor(random() * values.length)];
    const alphabet = ['a', 'a', 'f', 'W', '-', ' ', ' ', '\n'];

    const mismatches: { tagged: string; plain: number[]; rich: number[] }[] = [];
    for (let run = 0; run < 2000; run += 1) {
      const characters = Array.from({ length: 1 + Math.floor(random() * 25) }, () => pick(alphabet));
      let tagged = '';
      let open = false;
      for (const character of characters) {
        if (random() < 0.3) {
          tagged += open ? '</color>' : '<color=#f00>';
          open = !open;
        }
        tagged += character;
      }
      if (open) tagged += '</color>';
      const style = { align: pick(['center', 'right'] as const), letterSpacing: pick([0, 3, -2]) };
      const box = { width: 20 + Math.floor(random() * 121), height: 100 };
      const lefts = (text: string) =>
        layoutText(item({ text, ...style }), box, boxes).lines.map((line) => line.left);
      const plain = lefts(characters.join(''));
      const rich = lefts(tagged);
      if (plain.length !== rich.length || plain.some((left, index) => Math.abs(left - rich[index]) > 1e-9)) {
        mismatches.push({ tagged, plain, rich });
      }
    }

    expect(mismatches.slice(0, 3)).toEqual([]);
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
