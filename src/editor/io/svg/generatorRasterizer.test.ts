import { describe, expect, it } from 'vitest';

import { createGeneratorItem } from '../../document/documentDefaults';
import { getGenerator } from '../../generators';
import { createFakeContext2D } from '../../../test/fakeCanvasContext';
import { callsNamed, createRecorder } from '../../../test/recorder';
import { createGeneratorRasterizer } from './generatorRasterizer';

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
});
