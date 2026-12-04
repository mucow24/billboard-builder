import { BindGroup, FillGradient, Matrix, TextureSource } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';

import { FakeCanvasGradient } from '../../../../test/fakeCanvasContext';

// A GPU whose textures may be 8,192 texels a side.
vi.mock(import('../../../geometry/rasterCaps'), async (importOriginal) => ({
  ...(await importOriginal()),
  getMaxTextureSize: () => 8_192,
}));
import {
  drawGradientStrip,
  gradientMaskTransform,
  gradientStrip,
  isSeeThroughGradient,
  seeThroughColours,
  textGradientFill,
} from './textGradient';
import type { SeeThroughGradient } from './textGradient';

const texture = { text: 'Fade', style: { fontFamily: 'Strip Sans', fontSize: 48 }, padding: 16, resolution: 1.25 };
const gradient = (fill: string, secondaryFill: string, gradientAngle = 45) =>
  textGradientFill({ fill, secondaryFill, gradientEnabled: true, gradientAngle }, 200, 60, { x: 16, y: 10 }, texture);

const seeThrough = gradient('#ff000080', '#0000ff') as SeeThroughGradient;

/** The mask sprite's matrix: its texels (u, v in 0 to 1) to px of the text's texture. */
function maskMatrix(gradientAt: SeeThroughGradient): Matrix {
  const place = gradientMaskTransform(gradientAt);
  const matrix = new Matrix();
  matrix.scale(place.scaleX, place.scaleY).rotate(place.rotation).translate(place.x, place.y);
  return matrix;
}

/** Where a point of the texture lies along the line: 0 at its start, 1 at its end. */
const along = ({ line }: SeeThroughGradient, { x, y }: { x: number; y: number }) =>
  ((x - line.x0) * (line.x1 - line.x0) + (y - line.y0) * (line.y1 - line.y0)) /
  ((line.x1 - line.x0) ** 2 + (line.y1 - line.y0) ** 2);

describe('textGradientFill', () => {
  it("keeps Pixi's own gradient where both colours are opaque, and makes a see-through one otherwise", () => {
    expect(gradient('#ff0000', '#0000ffff')).toBeInstanceOf(FillGradient);
    expect(isSeeThroughGradient(seeThrough)).toBe(true);
    expect(isSeeThroughGradient(gradient('#ff0000', '#0000ff00'))).toBe(true);
    // Across the box from its start in the texture, as `buildPixiGradient` lays it.
    expect(seeThrough.line.x0 + seeThrough.line.x1).toBeCloseTo(200 + 32, 9);
    expect(seeThrough.line.y0 + seeThrough.line.y1).toBeCloseTo(60 + 20, 9);
  });

  it("fills the masked text with the gradient's colours made opaque, along the same line", () => {
    const fill = seeThroughColours(seeThrough);
    expect(fill.colorStops.map((stop) => stop.color)).toEqual(['#ff0000ff', '#0000ffff']);
    expect(fill.start).toEqual({ x: seeThrough.line.x0, y: seeThrough.line.y0 });
    expect(fill.end).toEqual({ x: seeThrough.line.x1, y: seeThrough.line.y1 });
  });
});

describe("the fact of Pixi that freeing a mask's strip relies on", () => {
  // Pixi's pooled mask filter keeps the last mask texture it drew with in a
  // bind group, which dies with a destroyed resource and breaks every mask
  // after. So PixiTextContent unloads a strip it frees, and never destroys it.
  it('keeps a bind group whose texture is unloaded, and loses one whose texture is destroyed', () => {
    const unloaded = new TextureSource({ width: 4, height: 1 });
    const kept = new BindGroup({ uMaskTexture: unloaded });
    unloaded.unload();
    expect(kept.getResource(0)).toBe(unloaded);
    const destroyed = new TextureSource({ width: 4, height: 1 });
    const lost = new BindGroup({ uMaskTexture: destroyed });
    destroyed.destroy();
    expect(lost.resources).toBeNull();
  });
});

describe('the mask of a large see-through gradient', () => {
  // A 2048 px text at 400%, its gradient at 45 degrees: one texel per device
  // pixel along the line would be about 11,600 texels, past a GPU that takes
  // 8,192 a side (the limit mocked above).
  const large: SeeThroughGradient = {
    kind: 'see-through-gradient',
    from: '#ff000080',
    to: '#0000ff',
    line: { x0: 0, y0: 0, x1: 2048, y1: 2048 },
    width: 2048,
    height: 2048,
    resolution: 4,
  };

  it("is no longer than the GPU's side limit, and still covers the texture along its line", () => {
    const { texels, step } = gradientStrip(large);
    expect(texels).toBeLessThanOrEqual(8_192);
    // Fewer texels than device pixels along the line: each covers more of it.
    expect(step * Math.hypot(2048, 2048) * large.resolution).toBeGreaterThan(1);
    const toStrip = maskMatrix(large).invert();
    for (const [x, y] of [
      [0, 0],
      [2048, 0],
      [0, 2048],
      [2048, 2048],
    ]) {
      const at = toStrip.apply({ x, y });
      expect(at.x).toBeGreaterThan(2 - 1e-9);
      expect(at.x).toBeLessThan(texels - 2 + 1e-9);
    }
  });
});

describe('the mask of a see-through gradient', () => {
  it("covers the whole texture, a texel per device pixel along the line, with a margin at both ends", () => {
    for (const angle of [0, 45, 90, 135, 200, 300]) {
      const gradientAt = gradient('#ff000080', '#0000ff', angle) as SeeThroughGradient;
      const { texels, step } = gradientStrip(gradientAt);
      const toStrip = maskMatrix(gradientAt).invert();
      for (const [x, y] of [
        [0, 0],
        [gradientAt.width, 0],
        [0, gradientAt.height],
        [gradientAt.width, gradientAt.height],
      ]) {
        const at = toStrip.apply({ x, y });
        expect(at.x, `${angle}`).toBeGreaterThan(2 - 1e-9);
        expect(at.x, `${angle}`).toBeLessThan(texels - 2 + 1e-9);
        expect(at.y, `${angle}`).toBeGreaterThan(0);
        expect(at.y, `${angle}`).toBeLessThan(1);
      }
      const { line } = gradientAt;
      expect(step * Math.hypot(line.x1 - line.x0, line.y1 - line.y0) * gradientAt.resolution).toBeCloseTo(1, 9);
    }
  });

  it("is opaque grey as light as the gradient is opaque, its ends on the line's ends", () => {
    for (const angle of [45, 135]) {
      const gradientAt = gradient('#ff000080', '#0000ff40', angle) as SeeThroughGradient;
      const canvas = drawGradientStrip(gradientAt);
      expect(canvas?.height).toBe(1);
      const ramp = (canvas?.getContext('2d')?.fillStyle ?? null) as FakeCanvasGradient | null;
      expect(ramp?.stops).toEqual([
        [0, 'rgb(128, 128, 128)'],
        [1, 'rgb(64, 64, 64)'],
      ]);
      const [u0 = NaN, , u1 = NaN] = ramp?.line ?? [];
      const toTexture = maskMatrix(gradientAt);
      expect(along(gradientAt, toTexture.apply({ x: u0, y: 0.5 }))).toBeCloseTo(0, 9);
      expect(along(gradientAt, toTexture.apply({ x: u1, y: 0.5 }))).toBeCloseTo(1, 9);
    }
  });
});
