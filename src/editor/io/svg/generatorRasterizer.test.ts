import { describe, expect, it } from 'vitest';

import { createGeneratorItem } from '../../document/documentDefaults';
import { getGenerator } from '../../generators';
import { createFakeContext2D } from '../../../test/fakeCanvasContext';
import { callsNamed, createRecorder } from '../../../test/recorder';
import { createGeneratorRasterizer, generatorRasterScale } from './generatorRasterizer';

function fakeCanvas() {
  const { target: ctx, calls } = createRecorder(createFakeContext2D());
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ctx,
    toDataURL: () => 'data:image/png;base64,STUB',
  };
  return { canvas, calls };
}

describe('createGeneratorRasterizer', () => {
  it("replays the generator's own draw into a supersampled canvas and returns its data URL", () => {
    const { canvas, calls } = fakeCanvas();
    const item = createGeneratorItem('bands', 100, 80);

    const rasterizer = createGeneratorRasterizer({
      createCanvas: () => canvas as unknown as HTMLCanvasElement,
      pixelRatio: 2,
    });

    const url = rasterizer.rasterizeGenerator(item, 100, 80);

    expect(url).toBe('data:image/png;base64,STUB');
    expect(canvas.width).toBe(200); // 100 * pixelRatio
    expect(canvas.height).toBe(160);
    // The bands, drawn in logical units under the pixel ratio, as the editor draws them.
    const expected = createRecorder(createFakeContext2D());
    expected.target.setTransform(2, 0, 0, 2, 0, 0);
    expected.target.clearRect(0, 0, 100, 80);
    getGenerator('bands')!.draw(expected.target, 100, 80, item.generatorParams, item.seed);
    expect(calls).toEqual(expected.calls);
    expect(callsNamed(calls, 'fill').length).toBeGreaterThan(0);
  });

  it('returns an empty string when the generator type is unknown', () => {
    const { canvas } = fakeCanvas();
    const rasterizer = createGeneratorRasterizer({
      createCanvas: () => canvas as unknown as HTMLCanvasElement,
      getGeneratorSpec: () => undefined,
    });
    const item = createGeneratorItem('bands', 10, 10);
    expect(rasterizer.rasterizeGenerator(item, 10, 10)).toBe('');
  });

  it('draws a canvas too large for twice its size at the largest scale the browsers draw, not at none (B87)', () => {
    expect(generatorRasterScale(2048, 2048, 2)).toBe(2);
    expect(generatorRasterScale(9000, 9000, 2)).toBeCloseTo(16_384 / 9000, 9);
    expect(generatorRasterScale(16_384, 16_384, 2)).toBe(1);
    // A long canvas of few pixels keeps its 2x.
    expect(generatorRasterScale(16_000, 100, 2)).toBe(2);

    const { canvas } = fakeCanvas();
    const rasterizer = createGeneratorRasterizer({ createCanvas: () => canvas as unknown as HTMLCanvasElement });
    rasterizer.rasterizeGenerator(createGeneratorItem('bands', 9000, 9000), 9000, 9000);
    expect(canvas.width * canvas.height).toBeLessThanOrEqual(16_384 * 16_384);
  });

  it('returns an empty string when the browser could not make the canvas (B87)', () => {
    const { canvas } = fakeCanvas();
    canvas.toDataURL = () => 'data:,';
    const rasterizer = createGeneratorRasterizer({ createCanvas: () => canvas as unknown as HTMLCanvasElement });
    expect(rasterizer.rasterizeGenerator(createGeneratorItem('bands', 10, 10), 10, 10)).toBe('');
  });
});
