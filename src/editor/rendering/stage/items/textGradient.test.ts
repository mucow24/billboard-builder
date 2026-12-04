import { FillGradient, Matrix, TextStyle, getCanvasFillStyle } from 'pixi.js';
import type { ConvertedFillStyle } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';

import { FakeCanvasGradient } from '../../../../test/fakeCanvasContext';
import { canvasTexture } from './canvasTexture';
import {
  drawGradientStrip,
  gradientPatternFill,
  gradientStrip,
  gradientStripMatrix,
  isSeeThroughGradient,
  textGradientFill,
} from './textGradient';
import type { SeeThroughGradient } from './textGradient';

const texture = { text: 'Fade', style: { fontFamily: 'Strip Sans', fontSize: 48 }, padding: 16, resolution: 1.25 };
const gradient = (fill: string, secondaryFill: string, gradientAngle = 45) =>
  textGradientFill({ fill, secondaryFill, gradientEnabled: true, gradientAngle }, 200, 60, { x: 16, y: 10 }, texture);

const seeThrough = gradient('#ff000080', '#0000ff') as SeeThroughGradient;

/** `matrix` applied to (x, y). */
const apply = (matrix: Matrix, x: number, y: number) => matrix.apply({ x, y });

describe('textGradientFill', () => {
  it("keeps Pixi's own gradient where both colours are opaque, and makes a see-through one otherwise", () => {
    expect(gradient('#ff0000', '#0000ffff')).toBeInstanceOf(FillGradient);
    expect(isSeeThroughGradient(seeThrough)).toBe(true);
    expect(isSeeThroughGradient(gradient('#ff0000', '#0000ff00'))).toBe(true);
    // Across the box from its start in the texture, as `buildPixiGradient` lays it.
    expect(seeThrough.line.x0 + seeThrough.line.x1).toBeCloseTo(200 + 32, 9);
    expect(seeThrough.line.y0 + seeThrough.line.y1).toBeCloseTo(60 + 20, 9);
  });
});

describe('the strip of a see-through gradient', () => {
  it("covers the whole texture's span along the line in one repeat, a texel per device pixel, with a margin at both ends", () => {
    for (const angle of [0, 45, 90, 135, 200, 300]) {
      const gradientAt = gradient('#ff000080', '#0000ff', angle) as SeeThroughGradient;
      const { texels, step, start } = gradientStrip(gradientAt);
      const toStrip = gradientStripMatrix(gradientAt).invert();
      const along = [
        [0, 0],
        [gradientAt.width, 0],
        [0, gradientAt.height],
        [gradientAt.width, gradientAt.height],
      ].map(([x, y]) => apply(toStrip, x, y).x);
      expect(Math.min(...along), `${angle}`).toBeGreaterThanOrEqual(start + 2);
      expect(Math.max(...along), `${angle}`).toBeLessThanOrEqual(start + texels - 2);
      const { line } = gradientAt;
      expect(step * Math.hypot(line.x1 - line.x0, line.y1 - line.y0) * gradientAt.resolution).toBeCloseTo(1, 9);
    }
  });

  it("puts the gradient's ends on the line's ends, every stop with its alpha", () => {
    const canvas = drawGradientStrip(seeThrough);
    expect(canvas?.height).toBe(1);
    const ramp = (canvas?.getContext('2d')?.fillStyle ?? null) as FakeCanvasGradient | null;
    expect(ramp?.stops).toEqual([
      [0, '#ff000080'],
      [1, '#0000ffff'],
    ]);
    const toTexture = gradientStripMatrix(seeThrough);
    const [u0 = NaN, , u1 = NaN] = ramp?.line ?? [];
    const { line } = seeThrough;
    // Where a point of the texture lies along the line: 0 at its start, 1 at its end.
    const along = ({ x, y }: { x: number; y: number }) =>
      ((x - line.x0) * (line.x1 - line.x0) + (y - line.y0) * (line.y1 - line.y0)) /
      ((line.x1 - line.x0) ** 2 + (line.y1 - line.y0) ** 2);
    expect(along(apply(toTexture, u0, 0))).toBeCloseTo(0, 9);
    expect(along(apply(toTexture, u1, 0))).toBeCloseTo(1, 9);
  });
});

describe("Pixi's canvas text and a FillPattern", () => {
  // Pixi's canvas text (getCanvasFillStyle) gives the 2D pattern the inverse of
  // the matrix FillPattern.setTransform was given, times the texture's size
  // over its frame. gradientPatternFill relies on it: if a Pixi upgrade
  // changes the convention, this fails, not a picture.
  it('hands the 2D pattern the matrix that lays the strip along the line', () => {
    const canvas = drawGradientStrip(seeThrough) as HTMLCanvasElement;
    const strip = canvasTexture(canvas);
    const setTransform = vi.fn();
    const context = { createPattern: vi.fn(() => ({ setTransform })) } as unknown as CanvasRenderingContext2D;
    const style = new TextStyle({ fill: gradientPatternFill(seeThrough, strip) });
    getCanvasFillStyle(style._fill as ConvertedFillStyle, context);

    expect(context.createPattern).toHaveBeenCalledWith(canvas, 'repeat');
    const given = setTransform.mock.calls[0][0] as Matrix;
    const wanted = gradientStripMatrix(seeThrough);
    for (const field of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) {
      expect(given[field]).toBeCloseTo(wanted[field], 9);
    }
    // It is Pixi's Matrix, whose translation (tx, ty) the canvas does not read:
    // a DOMMatrix takes it from e and f. So the strip's matrix has none.
    expect(given).toBeInstanceOf(Matrix);
    expect('e' in given || 'f' in given).toBe(false);
    expect([wanted.tx, wanted.ty]).toEqual([0, 0]);
    strip.destroy(true);
  });
});
