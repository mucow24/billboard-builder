import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TextOutlineShape } from '../../../text/types';
import { rasteriseVectorOutline } from './vectorOutlineImage';

// A GPU whose textures may be 16,384 texels a side.
vi.mock(import('../../../geometry/rasterCaps'), async (importOriginal) => ({
  ...(await importOriginal()),
  getMaxTextureSize: () => 16_384,
}));

/** A square of glyph outline `size` px a side. */
const square = (size: number): TextOutlineShape => {
  const d = `M0 0L${size} 0L${size} ${size}L0 ${size}Z`;
  return { d, unsmearedD: d, bold: null, area: { x: -10, y: -10, width: size + 20, height: size + 20 } };
};

describe('rasteriseVectorOutline', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // B24: the outline of faked bold has no cap on its area, only the GPU's side
  // limit, as its fill has (B18). 2,000 px at resolution 3 is 6,000 texels a
  // side (36 million texels), past the old cap of 8 million.
  it('keeps the requested resolution of a large outline, up to the side limit', () => {
    vi.stubGlobal('Path2D', class {});
    const image = rasteriseVectorOutline([square(2000)], 4, 3);
    expect(image?.resolution).toBe(3);
    expect(image?.canvas.width).toBeGreaterThan(6000);
    // Past the side limit the resolution is clamped.
    const clamped = rasteriseVectorOutline([square(2000)], 4, 12);
    expect(clamped?.resolution).toBeLessThan(16_384 / 2000);
    expect(clamped?.resolution).toBeGreaterThan(7);
  });
});
