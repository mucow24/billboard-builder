import { describe, expect, it, vi } from 'vitest';

import { createTextItem } from '../../document/documentDefaults';
import type { TextCanvasItem } from '../../document/documentTypes';
import { fakeMeasurer } from '../../../test/svgExportFakes';
import { layoutText } from '../../text/layoutText';
import { textHitTest, textItemHitTest, textLineHitRects } from './textHitArea';

// The fake measure: 10 px a character. Lines 20 px apart (font size 10, line height 2).
const text = (overrides: Partial<TextCanvasItem>) =>
  createTextItem({
    x: 0,
    y: 0,
    width: 100,
    height: 30,
    fontSize: 10,
    lineHeight: 2,
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    ...overrides,
  });

describe('textLineHitRects', () => {
  it('gives each drawn line a band from its left end across its width, a line tall', () => {
    const item = text({ text: 'aaaa\nbb\n\ncccccc' });
    const rects = textLineHitRects(layoutText(item, { width: 100, height: 30 }, fakeMeasurer), item.fontSize);

    // The blank third line draws nothing and gives no band.
    expect(rects).toEqual([
      { x: 0, y: 0, width: 40, height: 20 },
      { x: 0, y: 20, width: 20, height: 20 },
      { x: 0, y: 60, width: 60, height: 20 },
    ]);
  });

  it('follows the alignment, and is a font size tall when the lines are closer than that', () => {
    const item = text({ text: 'aa\nbbbb', align: 'right', lineHeight: 0.5 });
    const rects = textLineHitRects(layoutText(item, { width: 100, height: 30 }, fakeMeasurer), item.fontSize);

    expect(rects).toEqual([
      { x: 80, y: 0, width: 20, height: 10 },
      { x: 60, y: 5, width: 40, height: 10 },
    ]);
  });
});

describe('textHitTest', () => {
  it('hits anywhere in the box without laying the text out', () => {
    const lines = vi.fn(() => []);
    const contains = textHitTest({ width: 100, height: 30 }, lines);

    expect(contains(0, 0)).toBe(true);
    expect(contains(100, 30)).toBe(true);
    expect(contains(50, 15)).toBe(true);
    expect(lines).not.toHaveBeenCalled();
  });

  it('hits a line drawn outside the box, and nothing beside it; the lines are asked for once', () => {
    const lines = vi.fn(() => [{ x: 0, y: 40, width: 60, height: 20 }]);
    const contains = textHitTest({ width: 100, height: 30 }, lines);

    expect(contains(30, 50)).toBe(true);
    expect(contains(70, 50)).toBe(false);
    expect(contains(30, 61)).toBe(false);
    expect(contains(-1, 15)).toBe(false);
    expect(lines).toHaveBeenCalledTimes(1);
  });
});

describe('textItemHitTest', () => {
  it('hits the lines a short box overflows, below it, whatever the vertical alignment', () => {
    for (const verticalAlign of ['top', 'middle', 'bottom'] as const) {
      // Three lines, 60 px, in a box 30 px tall: the third runs from 40 to 60.
      const contains = textItemHitTest(text({ text: 'aaaa\nbbbb\ncc', verticalAlign }), fakeMeasurer);

      expect(contains(10, 50)).toBe(true);
      // Right of the short third line, and below the last.
      expect(contains(50, 50)).toBe(false);
      expect(contains(10, 70)).toBe(false);
    }
  });

  it('hits a word wider than its box where it runs out past the right edge', () => {
    const contains = textItemHitTest(text({ text: 'aaaaaaaaaaaaaa', width: 100, height: 30 }), fakeMeasurer);

    expect(contains(130, 10)).toBe(true);
    expect(contains(150, 10)).toBe(false);
  });
});
