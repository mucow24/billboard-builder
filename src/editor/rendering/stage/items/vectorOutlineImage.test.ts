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
    const image = rasteriseVectorOutline([square(2000)], 4, { x: 0, y: 0, resolution: 3, padding: 0 });
    expect(image?.resolution).toBe(3);
    expect(image?.canvas.width).toBeGreaterThan(6000);
    // Past the side limit the resolution is clamped.
    const clamped = rasteriseVectorOutline([square(2000)], 4, { x: 0, y: 0, resolution: 12, padding: 0 });
    expect(clamped?.resolution).toBeLessThan(16_384 / 2000);
    expect(clamped?.resolution).toBeGreaterThan(7);
  });

  // B14: the outline is drawn on its fill's texels, at the fill's resolution
  // and from a corner on the fill's blocks of 16 texels, so that both sit on
  // the same texels in every mip level.
  // At fractional resolutions too, and with the fill's padding, which moves the
  // image a block further out (B36).
  it.each([
    { resolution: 1.5, padding: 0 },
    { resolution: 1.25, padding: 0 },
    { resolution: 1.25, padding: 16 / 1.25 },
    { resolution: 2.5, padding: 0 },
    { resolution: 2.5, padding: 2 * (16 / 2.5) },
  ])('puts the image on the texel grid of the fill it goes around (resolution $resolution, padding $padding)', ({ resolution, padding }) => {
    vi.stubGlobal('Path2D', class {});
    const fill = { x: 7.3, y: 2.9, resolution, padding };
    const image = rasteriseVectorOutline([square(100)], 4, fill);
    expect(image?.resolution).toBe(resolution);
    const blocks = (offset: number) => (offset * fill.resolution) / 16;
    expect(blocks(image!.x - fill.x)).toBeCloseTo(Math.round(blocks(image!.x - fill.x)), 9);
    expect(blocks(image!.y - fill.y)).toBeCloseTo(Math.round(blocks(image!.y - fill.y)), 9);
    // It still holds the whole outline: the square's ink and half the stroke and a px past it.
    expect(image!.x).toBeLessThanOrEqual(-3);
    expect(image!.y).toBeLessThanOrEqual(-3);
    expect(image!.x + image!.canvas.width / fill.resolution).toBeGreaterThanOrEqual(103);
    expect(image!.y + image!.canvas.height / fill.resolution).toBeGreaterThanOrEqual(103);
  });

  // B36: the outline goes under its fill, and a quad drawn under another on
  // exactly the same quad loses samples along their diagonal to the one below.
  it('starts the image at least a block outside the quad of the fill over it', () => {
    vi.stubGlobal('Path2D', class {});
    for (const resolution of [1, 1.5, 2.5, 3]) {
      const block = 16 / resolution;
      for (const padding of [block, 2 * block]) {
        const fill = { x: 7.3, y: 2.9, resolution, padding };
        const image = rasteriseVectorOutline([square(100)], 4, fill);
        expect(image!.x).toBeLessThan(fill.x - padding - block + 1e-9);
        expect(image!.y).toBeLessThan(fill.y - padding - block + 1e-9);
      }
    }
  });
});
