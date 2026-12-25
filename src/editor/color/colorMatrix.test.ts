import { describe, expect, it } from 'vitest';

import {
  IDENTITY_COLOR_MATRIX,
  brightnessContrastMatrix,
  saturateMatrix,
  tintMatrix,
} from './colorMatrix';

describe('brightnessContrastMatrix', () => {
  it('returns null when there is nothing to adjust', () => {
    expect(brightnessContrastMatrix(0, 0)).toBeNull();
  });

  it('applies brightness as an offset with a unit factor when contrast is 0', () => {
    const m = brightnessContrastMatrix(0.2, 0)!;
    // diagonal RGB factor stays 1
    expect(m[0]).toBeCloseTo(1, 6);
    expect(m[6]).toBeCloseTo(1, 6);
    expect(m[12]).toBeCloseTo(1, 6);
    // RGB offset column == brightness
    expect(m[4]).toBeCloseTo(0.2, 6);
    expect(m[9]).toBeCloseTo(0.2, 6);
    expect(m[14]).toBeCloseTo(0.2, 6);
    // alpha row untouched
    expect(m[18]).toBeCloseTo(1, 6);
  });

  it('scales around the 0.5 midpoint for contrast', () => {
    const m = brightnessContrastMatrix(0, 100)!;
    const factor = ((100 + 100) / 100) ** 2; // 4
    expect(m[0]).toBeCloseTo(factor, 6);
    expect(m[4]).toBeCloseTo(0.5 * (1 - factor), 6); // -1.5
  });
});

describe('tintMatrix', () => {
  it('returns null when tint is fully transparent', () => {
    expect(tintMatrix(255, 0, 0, 0)).toBeNull();
  });

  it('blends each channel toward the tint color by alpha', () => {
    const m = tintMatrix(255, 0, 0, 0.5)!;
    expect(m[0]).toBeCloseTo(0.5, 6); // 1 - a
    expect(m[4]).toBeCloseTo(0.5, 6); // r/255 * a
    expect(m[6]).toBeCloseTo(0.5, 6);
    expect(m[9]).toBeCloseTo(0, 6); // g/255 * a
    expect(m[12]).toBeCloseTo(0.5, 6);
    expect(m[14]).toBeCloseTo(0, 6); // b/255 * a
    expect(m[18]).toBeCloseTo(1, 6);
  });
});

/** feColorMatrix type="saturate", as the Filter Effects spec writes it. */
function specSaturate(s: number) {
  return [
    0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0, 0,
    0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s, 0, 0,
    0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s, 0, 0,
    0, 0, 0, 1, 0,
  ];
}

describe('saturateMatrix', () => {
  it('returns null at 1, where it changes nothing', () => {
    expect(saturateMatrix(1)).toBeNull();
  });

  it.each([0, 0.5, 1.5, 2])("is SVG's saturate matrix at %s", (s) => {
    const m = saturateMatrix(s)!;
    specSaturate(s).forEach((value, index) => expect(m[index]).toBeCloseTo(value, 9));
  });

  it('turns every colour grey at 0, by luminance', () => {
    const m = saturateMatrix(0)!;
    for (const row of [0, 5, 10]) expect(m.slice(row, row + 3)).toEqual([0.213, 0.715, 0.072]);
  });

  it('leaves a grey grey at any amount, and alpha alone', () => {
    const m = saturateMatrix(2)!;
    for (const row of [0, 5, 10]) expect(m[row] + m[row + 1] + m[row + 2]).toBeCloseTo(1, 9);
    expect(m.slice(15)).toEqual([0, 0, 0, 1, 0]);
  });
});

describe('IDENTITY_COLOR_MATRIX', () => {
  it('is a 4x5 row-major identity', () => {
    expect(IDENTITY_COLOR_MATRIX).toEqual([
      1, 0, 0, 0, 0,
      0, 1, 0, 0, 0,
      0, 0, 1, 0, 0,
      0, 0, 0, 1, 0,
    ]);
  });
});
