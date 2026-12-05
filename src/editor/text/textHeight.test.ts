import { describe, expect, it } from 'vitest';

import { createTextItem } from '../document/documentDefaults';
import type { TextCanvasItem } from '../document/documentTypes';
import { fakeMeasurer } from '../../test/svgExportFakes';
import { FAKE_ADVANCE_PER_EM } from '../../test/fakeCanvasContext';
import { inkWidthOf } from './textMeasurement';
import { layoutText } from './layoutText';
import {
  measureTextBlockHeight,
  measureTextTop,
  measureWordWrappedTextBlockHeight,
  measureWordWrappedTextHeight,
} from './textHeight';
import type { TextMeasure } from './types';

describe('text measurement', () => {
  it('counts a line for every line break, carriage returns included', () => {
    const CR = String.fromCharCode(13);
    const LF = String.fromCharCode(10);
    const heightOf = (text: string) =>
      measureWordWrappedTextHeight(
        createTextItem({ text, height: 1, fontSize: 10, lineHeight: 1, padding: { top: 0, right: 0, bottom: 0, left: 0 } }),
        320,
      );

    expect(heightOf(`a${CR}b`)).toBe(20);
    expect(heightOf(`a${CR}${LF}b`)).toBe(20);
    expect(heightOf(`a${CR}${CR}b`)).toBe(30);
    // Like the layout, a line after a line break that ends the text.
    expect(heightOf(`a${LF}`)).toBe(20);
    expect(heightOf(`a${CR}${LF}  `)).toBe(20);
    expect(heightOf(`a${LF}${LF}`)).toBe(30);
  });

  it('measures with the canvas, which may make a box smaller than it was', () => {
    // The test canvas advances 6px a character at 10px: "alpha beta gamma" is
    // 96px, and " delta" would take it past 120px, so there are two lines.
    const item = createTextItem({
      width: 320,
      height: 96,
      text: 'alpha beta gamma delta epsilon zeta',
      fontSize: 10,
      lineHeight: 1,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
    });

    expect(FAKE_ADVANCE_PER_EM * item.fontSize).toBe(6);
    expect(measureWordWrappedTextHeight(item, 120)).toBe(20);
  });

  it('stacks lines upwards for a negative line height, and still sizes a box at least 1 high', () => {
    const item = createTextItem({
      text: 'one\ntwo\nthree',
      fontSize: 10,
      lineHeight: -2,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
    });

    // Three lines, each 20 px above the one before.
    expect(measureWordWrappedTextBlockHeight(item, 320)).toBe(-60);
    expect(measureWordWrappedTextBlockHeight({ ...item, lineHeight: 0 }, 320)).toBe(0);
    expect(measureWordWrappedTextHeight(item, 320)).toBe(1);
  });

  // The tests of padding below compare heights, measured at 5 px a character.
  const heightAtFivePx = (item: TextCanvasItem, width: number) =>
    measureTextBlockHeight(item, width, measureOf((text) => ({ width: text.length * 5 })));

  it('measures wrapping against the inner content width after horizontal padding', () => {
    const text = 'One two three four five six seven eight nine ten eleven twelve.';
    const heightWithPadding = heightAtFivePx(
      createTextItem({
        width: 320,
        height: 96,
        text,
        padding: { top: 0, right: 24, bottom: 0, left: 24 },
      }),
      120,
    );
    const heightWithoutPadding = heightAtFivePx(
      createTextItem({
        width: 320,
        height: 96,
        text,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      }),
      120,
    );

    expect(heightWithPadding).toBeGreaterThan(heightWithoutPadding);
  });

  it('adds vertical padding to the measured text height', () => {
    const text = 'alpha beta gamma delta epsilon zeta';
    const baseHeight = heightAtFivePx(
      createTextItem({
        width: 320,
        height: 24,
        text,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      }),
      120,
    );
    const paddedHeight = heightAtFivePx(
      createTextItem({
        width: 320,
        height: 24,
        text,
        padding: { top: 12, right: 0, bottom: 18, left: 0 },
      }),
      120,
    );

    expect(paddedHeight).toBe(baseHeight + 30);
  });


  it('supports negative horizontal padding by widening the inner content width', () => {
    const text = 'One two three four five six seven eight nine ten eleven twelve.';
    const heightWithNegativePadding = heightAtFivePx(
      createTextItem({
        width: 320,
        height: 96,
        text,
        padding: { top: 0, right: -24, bottom: 0, left: -24 },
      }),
      120,
    );
    const heightWithoutPadding = heightAtFivePx(
      createTextItem({
        width: 320,
        height: 96,
        text,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      }),
      120,
    );

    expect(heightWithNegativePadding).toBeLessThan(heightWithoutPadding);
  });

  it('supports negative vertical padding by reducing the measured total height', () => {
    const text = 'alpha beta gamma delta epsilon zeta';
    const baseHeight = heightAtFivePx(
      createTextItem({
        width: 320,
        height: 24,
        text,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      }),
      120,
    );
    const paddedHeight = heightAtFivePx(
      createTextItem({
        width: 320,
        height: 24,
        text,
        padding: { top: -12, right: 0, bottom: -18, left: 0 },
      }),
      120,
    );

    expect(paddedHeight).toBe(baseHeight - 30);
  });

  // Pixi takes a word to be as wide as its ink where that reaches past its
  // advance, as an italic's last letter does. Here "leaf" advances 40px and its
  // ink is 46px wide: "leaf leaf" is 102px wide to Pixi, 90px by advance.
  it('wraps a word by its ink where that is wider than its advance', () => {
    const measure = measureOf((text) => ({
      width: text.length * 10,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: text.length * 10 + (text.endsWith('f') ? 6 : 0),
    }));
    const item = createTextItem({
      text: 'leaf leaf',
      fontSize: 10,
      lineHeight: 1,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
    });

    expect(measureTextBlockHeight(item, 102, measure)).toBe(10);
    expect(measureTextBlockHeight(item, 101, measure)).toBe(20);
  });

  // The canvas draws no line after a line break that ends the text, but the
  // height that places middle- and bottom-aligned text counts a blank one (see
  // `layoutWrappedText`), a carriage return's as a line feed's.
  it('counts a blank line after a line break at the end of the text', () => {
    const measure = measureOf((text) => ({ width: text.length * 10 }));
    const heightOf = (text: string) =>
      measureTextBlockHeight(
        createTextItem({ text, fontSize: 10, lineHeight: 1, padding: { top: 0, right: 0, bottom: 0, left: 0 } }),
        320,
        measure,
      );

    expect(heightOf('alpha')).toBe(10);
    expect(heightOf(`alpha${String.fromCharCode(10)}`)).toBe(20);
    expect(heightOf(`alpha${String.fromCharCode(13)}`)).toBe(20);
    expect(heightOf(`alpha${String.fromCharCode(10)}beta`)).toBe(20);
  });

  // Decision 9: the canvas places middle- and bottom-aligned lines by the
  // exact height of the block, as the SVG export does, not by the box's whole-px height.
  it('puts the top of the lines where the exact height of the block puts them', () => {
    // Three lines 11.5 px apart: 34.5 px of text in a box 100 px tall.
    const box = { width: 320, height: 100 };
    const text = (overrides: Partial<TextCanvasItem>) =>
      createTextItem({
        text: 'a\nb\nc',
        fontSize: 10,
        lineHeight: 1.15,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        ...overrides,
      });
    const topOf = (item: TextCanvasItem) => measureTextTop(item, box, fakeMeasurer);

    expect(topOf(text({ verticalAlign: 'top' }))).toBe(0);
    expect(topOf(text({ verticalAlign: 'middle' }))).toBeCloseTo(32.75, 9);
    expect(topOf(text({ verticalAlign: 'bottom' }))).toBeCloseTo(65.5, 9);
    // With padding, inside it.
    expect(topOf(text({ verticalAlign: 'bottom', padding: { top: 4, right: 0, bottom: 6, left: 0 } }))).toBeCloseTo(59.5, 9);
    // Where the SVG export puts the first line, tagged or not.
    for (const item of [text({ verticalAlign: 'middle' }), text({ verticalAlign: 'bottom', text: 'a\n<b>b</b>\nc' })]) {
      expect(topOf(item)).toBe(layoutText(item, box, fakeMeasurer).lines[0].top);
    }
  });

  // Underlined text is laid out as tagged text is, and breaks into the same lines.
  it('counts the lines of tagged and underlined text as of the same text without', () => {
    const plain = createTextItem({ text: 'alpha beta gamma delta epsilon zeta', fontSize: 10 });
    const height = measureWordWrappedTextHeight(plain, 120);

    expect(measureWordWrappedTextHeight({ ...plain, underline: true }, 120)).toBe(height);
    expect(measureWordWrappedTextHeight({ ...plain, text: 'alpha <b>beta</b> gamma delta <i>epsilon</i> zeta' }, 120)).toBe(
      height,
    );
  });
});

/** A measure whose canvas measures text with `measureText`, at any font. */
function measureOf(measureText: (text: string) => Partial<TextMetrics>): TextMeasure {
  const metrics = (text: string) => ({ width: 0, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 0, ...measureText(text) });
  return {
    ...fakeMeasurer,
    measureWidth: (_item, text) => metrics(text).width,
    measureInkWidth: (_item, text) => inkWidthOf(metrics(text)),
  };
}
