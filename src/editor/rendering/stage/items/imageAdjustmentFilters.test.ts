import { describe, expect, it } from 'vitest';

import { brightnessContrastMatrix, saturateMatrix, tintMatrix } from '../../../color/colorMatrix';
import { DEFAULT_IMAGE_ADJUSTMENTS } from '../../../document/imageAdjustments';
import type { ColorMatrixFilter } from 'pixi.js';
import { buildImageAdjustmentFilters } from './imageAdjustmentFilters';

const matricesOf = (filters: ReturnType<typeof buildImageAdjustmentFilters>) =>
  (filters ?? []).map((filter) => Array.from((filter as ColorMatrixFilter).matrix));

describe('buildImageAdjustmentFilters', () => {
  it('adds no filter at the neutral values, Saturation 100 included', () => {
    expect(buildImageAdjustmentFilters({ ...DEFAULT_IMAGE_ADJUSTMENTS })).toBeUndefined();
    expect(buildImageAdjustmentFilters({ ...DEFAULT_IMAGE_ADJUSTMENTS, saturation: 100 })).toBeUndefined();
  });

  it('adds one pass for Saturation alone', () => {
    expect(matricesOf(buildImageAdjustmentFilters({ ...DEFAULT_IMAGE_ADJUSTMENTS, saturation: 0 }))).toEqual([saturateMatrix(0)]);
  });

  it('runs brightness and contrast, then saturation, then tint, as the SVG export does', () => {
    const filters = buildImageAdjustmentFilters({ brightness: 120, contrast: 70, tintColor: '#ff0000', tintStrength: 50, saturation: 180 });
    expect(matricesOf(filters)).toEqual([brightnessContrastMatrix(0.2, 40), saturateMatrix(1.8), tintMatrix(255, 0, 0, 0.5)]);
  });
});
