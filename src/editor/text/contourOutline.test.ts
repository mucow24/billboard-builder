import { describe, expect, it } from 'vitest';

import { outlineBox } from './contourOutline';
import type { TextOutlineShape } from './types';

describe('outlineBox', () => {
  const area = { x: -100, y: -100, width: 400, height: 300 };
  const shape = (overrides: Partial<TextOutlineShape>): TextOutlineShape => ({
    d: 'M10 20L50 20L50 80Z',
    unsmearedD: 'M10 20L50 20L50 80Z',
    bold: null,
    area,
    ...overrides,
  });

  it('is the box of the contours\' points, grown by half the outline and a px', () => {
    expect(outlineBox(shape({}), 6)).toEqual({ left: 6, top: 16, right: 54, bottom: 84 });
  });

  it('counts control points, and numbers written without a space before a minus', () => {
    const curved = shape({ d: 'M0 0Q30-10 60 0C70 5 70 15 60 20Z' });
    expect(outlineBox(curved, 0)).toEqual({ left: -1, top: -11, right: 71, bottom: 21 });
  });

  it('leaves room for the growth of faked bold, miters included', () => {
    const grown = shape({ bold: { kind: 'stroke', width: 2 } });
    // Half the outline (3), twice the growth (4) and a px.
    expect(outlineBox(grown, 6)).toEqual({ left: 2, top: 12, right: 58, bottom: 88 });
  });

  it('never leaves the area', () => {
    const tight = { x: 8, y: 18, width: 44, height: 64 };
    expect(outlineBox(shape({ area: tight }), 20)).toEqual({ left: 8, top: 18, right: 52, bottom: 82 });
  });

  it('is the whole area for path data it cannot read', () => {
    const whole = { left: -100, top: -100, right: 300, bottom: 200 };
    expect(outlineBox(shape({ d: 'M10 20h40v60z' }), 6)).toEqual(whole);
    expect(outlineBox(shape({ d: '' }), 6)).toEqual(whole);
    expect(outlineBox(shape({ d: 'M10 20L50' }), 6)).toEqual(whole);
  });
});
