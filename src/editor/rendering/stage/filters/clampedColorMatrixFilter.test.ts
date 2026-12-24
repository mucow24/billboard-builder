import { ColorMatrixFilter } from 'pixi.js';
import { describe, expect, it } from 'vitest';

import { ClampedColorMatrixFilter } from './clampedColorMatrixFilter';

describe('ClampedColorMatrixFilter', () => {
  it('clamps each channel before premultiplying again, in the WebGL program it draws with (B106)', () => {
    const fragment = new ClampedColorMatrixFilter().glProgram.fragment ?? '';
    const clampAt = fragment.indexOf('clamp(mix(color.rgb, result.rgb, uAlpha), 0.0, 1.0)');
    expect(clampAt).toBeGreaterThan(-1);
    expect(fragment.indexOf('rgb *= result.a')).toBeGreaterThan(clampAt);
  });

  it("takes a matrix as Pixi's colour-matrix filter does", () => {
    const filter = new ClampedColorMatrixFilter();
    const matrix = [2, 0, 0, 0, 0.1, 0, 2, 0, 0, 0.1, 0, 0, 2, 0, 0.1, 0, 0, 0, 1, 0];
    filter.matrix = matrix as typeof filter.matrix;
    expect(filter).toBeInstanceOf(ColorMatrixFilter);
    expect(Array.from(filter.matrix)).toEqual(matrix);
  });
});
