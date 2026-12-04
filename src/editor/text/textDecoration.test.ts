import { describe, expect, it } from 'vitest';

import type { RichTextPaint, RichTextRun } from '../document/richText';
import type { RichTextLine } from './richTextLayout';
import { hasTextDecoration, textDecorationLine, textDecorationRects } from './textDecoration';

const run = (overrides: Partial<RichTextRun> = {}): RichTextRun => ({
  text: 'xx',
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
  paint: null,
  ...overrides,
});

/** A line of fragments 20 wide, `gap` apart, one per run. */
function lineOf(runs: RichTextRun[], gap = 0): RichTextLine {
  const fragments = runs.map((fragmentRun, index) => ({
    text: fragmentRun.text,
    run: fragmentRun,
    x: index * (20 + gap),
    width: 20,
    advance: 20,
  }));
  return { fragments, width: runs.length * 20 + Math.max(runs.length - 1, 0) * gap };
}

const ITEM = { fontSize: 40, lineHeight: 1.5, underline: false, strikethrough: false };
const ORIGIN = [{ left: 100, top: 10 }];
const BASELINE = 30;
const RED: RichTextPaint = { kind: 'color', color: '#ff0000' };
const FADE: RichTextPaint = { kind: 'gradient', start: '#ff0000', end: '#0000ff', angle: 90 };

const spans = (rects: { x: number; width: number }[]) => rects.map(({ x, width }) => [x, x + width]);

describe('textDecorationLine', () => {
  it('puts the underline below the strikethrough, which is above the baseline', () => {
    const underline = textDecorationLine('underline', 40);
    const strikethrough = textDecorationLine('strikethrough', 40);
    expect(strikethrough.offset + strikethrough.thickness).toBeLessThan(0);
    expect(underline.offset).toBeGreaterThan(strikethrough.offset + strikethrough.thickness);
    expect(underline.thickness).toBeGreaterThan(0);
    expect(strikethrough.thickness).toBeGreaterThan(0);
  });

  it('scales with the font size', () => {
    for (const kind of ['underline', 'strikethrough'] as const) {
      const small = textDecorationLine(kind, 20);
      const large = textDecorationLine(kind, 80);
      expect(large.offset).toBeCloseTo(small.offset * 4);
      expect(large.thickness).toBeCloseTo(small.thickness * 4);
    }
  });
});

describe('hasTextDecoration', () => {
  it('is true for an item with either line', () => {
    expect(hasTextDecoration(ITEM)).toBe(false);
    expect(hasTextDecoration({ ...ITEM, underline: true })).toBe(true);
    expect(hasTextDecoration({ ...ITEM, strikethrough: true })).toBe(true);
  });
});

describe('textDecorationRects', () => {
  it('draws nothing for text without a line', () => {
    expect(textDecorationRects(ITEM, [lineOf([run(), run({ bold: true })])], ORIGIN, BASELINE)).toEqual([]);
  });

  it('places a tagged run\'s underline under its fragment, by the baseline and the font size', () => {
    const [rect, ...rest] = textDecorationRects(
      ITEM,
      [lineOf([run(), run({ underline: true }), run()])],
      ORIGIN,
      BASELINE,
    );
    const { offset, thickness } = textDecorationLine('underline', 40);
    expect(rest).toEqual([]);
    expect(rect).toMatchObject({
      kind: 'underline',
      x: 120,
      width: 20,
      y: 10 + BASELINE + offset,
      height: thickness,
      paint: null,
    });
  });

  it('runs one rectangle under neighbours painted alike, the letter spacing between them included', () => {
    const rects = textDecorationRects(
      { ...ITEM, underline: true },
      [lineOf([run(), run({ bold: true }), run()], 4)],
      ORIGIN,
      BASELINE,
    );
    expect(spans(rects)).toEqual([[100, 168]]);
  });

  it('starts a new rectangle where the paint changes, with no gap between the two', () => {
    const rects = textDecorationRects(
      { ...ITEM, underline: true },
      [lineOf([run(), run({ paint: RED }), run({ paint: RED, bold: true }), run()], 4)],
      ORIGIN,
      BASELINE,
    );
    expect(spans(rects)).toEqual([
      [100, 124],
      [124, 172],
      [172, 192],
    ]);
    expect(rects.map((rect) => rect.paint)).toEqual([null, RED, null]);
  });

  it('gives every fragment with a gradient of its own a rectangle, painted across that fragment\'s line box', () => {
    const rects = textDecorationRects(
      { ...ITEM, strikethrough: true },
      [lineOf([run({ paint: FADE }), run({ paint: FADE, bold: true })])],
      ORIGIN,
      BASELINE,
    );
    expect(spans(rects)).toEqual([
      [100, 120],
      [120, 140],
    ]);
    expect(rects[1].paintBox).toEqual({ x: 120, y: 10, width: 20, height: 60 });
  });

  it('stops a line at a fragment without it', () => {
    const rects = textDecorationRects(
      ITEM,
      [lineOf([run({ underline: true }), run(), run({ underline: true })], 4)],
      ORIGIN,
      BASELINE,
    );
    expect(spans(rects)).toEqual([
      [100, 120],
      [148, 168],
    ]);
  });

  it('draws both lines where a run has both, and each on every line of the text', () => {
    const both = run({ underline: true, strikethrough: true });
    const rects = textDecorationRects(
      ITEM,
      [lineOf([both]), lineOf([]), lineOf([both])],
      [
        { left: 0, top: 0 },
        { left: 0, top: 60 },
        { left: 5, top: 120 },
      ],
      BASELINE,
    );
    expect(rects.map((rect) => [rect.kind, rect.x, rect.y - textDecorationLine(rect.kind, 40).offset])).toEqual([
      ['underline', 0, 30],
      ['strikethrough', 0, 30],
      ['underline', 5, 150],
      ['strikethrough', 5, 150],
    ]);
  });
});
