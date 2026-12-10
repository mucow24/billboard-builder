import { describe, expect, it } from 'vitest';

import { createFakeContext2D } from '../../test/fakeCanvasContext';
import { callsNamed, createRecorder } from '../../test/recorder';
import { scanlinesGeneratorSpec, type ScanlinesGeneratorParams } from './scanlinesGenerator';

/** The lines drawn, and the fill they were drawn in. */
function draw(width: number, height: number, overrides: Partial<ScanlinesGeneratorParams> = {}) {
  const { target: ctx, calls } = createRecorder(createFakeContext2D());
  scanlinesGeneratorSpec.draw(ctx, width, height, { ...scanlinesGeneratorSpec.createDefaultParams(), ...overrides }, 0);
  return { lines: callsNamed(calls, 'fillRect'), fills: callsNamed(calls, 'fillStyle').map(([style]) => style) };
}

describe('scanlinesGeneratorSpec', () => {
  it('defaults to solid black lines, with opacity apart from an opaque color', () => {
    expect(scanlinesGeneratorSpec.createDefaultParams()).toEqual({
      generatorType: 'scanlines',
      scanlineColor: '#000000',
      scanlineSecondaryColor: '#30f2ff',
      scanlineGradient: false,
      scanlineGradientAngle: 0,
      scanlineGradientPerLine: false,
      opacity: 1,
      scanlineHeight: 5,
      scanlineSpacing: 5,
    });
  });

  it('draws default scanlines with 5px height and a 5px gap', () => {
    const { lines, fills } = draw(8, 16);

    expect(fills).toEqual(['rgba(0, 0, 0, 1)']);
    expect(lines).toEqual([
      [0, 0, 8, 5],
      [0, 10, 8, 5],
    ]);
  });

  it('draws taller scanlines with the configured gap', () => {
    const { lines } = draw(12, 20, { opacity: 0.09, scanlineHeight: 3, scanlineSpacing: 4 });

    expect(lines).toEqual([
      [0, 0, 12, 3],
      [0, 7, 12, 3],
      [0, 14, 12, 3],
    ]);
  });

  it('supports zero spacing and applies the opacity setting to the color', () => {
    const { lines, fills } = draw(10, 7, { scanlineColor: '#112233', opacity: 0.5, scanlineHeight: 2, scanlineSpacing: 0 });

    expect(fills).toEqual(['rgba(17, 34, 51, 0.5)']);
    expect(lines).toEqual([
      [0, 0, 10, 2],
      [0, 2, 10, 2],
      [0, 4, 10, 2],
      [0, 6, 10, 2],
    ]);
  });

  // Unlike the generators with an opacity that skip drawing at 0 (allGenerators.test.ts).
  it('still draws its lines at opacity 0, fully transparent', () => {
    const { lines, fills } = draw(8, 16, { opacity: 0 });

    expect(fills).toEqual(['rgba(0, 0, 0, 0)']);
    expect(lines).toHaveLength(2);
  });

  describe('with the gradient on', () => {
    const gradientOf = (calls: ReturnType<typeof createRecorder>['calls']) => {
      const [style] = callsNamed(calls, 'fillStyle').at(-1) ?? [];
      return style as unknown as { line: number[]; stops: [number, string][] };
    };
    const drawGradient = (overrides: Partial<ScanlinesGeneratorParams>) => {
      const { target: ctx, calls } = createRecorder(createFakeContext2D());
      const params = {
        ...scanlinesGeneratorSpec.createDefaultParams(),
        scanlineColor: '#ff0000',
        scanlineSecondaryColor: '#0000ff',
        scanlineGradient: true,
        opacity: 0.5,
        ...overrides,
      };
      scanlinesGeneratorSpec.draw(ctx, 8, 16, params, 0);
      return { calls, gradient: gradientOf(calls) };
    };

    it('runs one gradient across the whole canvas, from the color to the second, both at the line opacity', () => {
      const { calls, gradient } = drawGradient({});

      // 0 degrees: top to bottom, down the middle of the canvas.
      expect(gradient.line).toEqual([4, 0, 4, 16]);
      expect(gradient.stops).toEqual([
        [0, 'rgba(255, 0, 0, 0.5)'],
        [1, 'rgba(0, 0, 255, 0.5)'],
      ]);
      expect(callsNamed(calls, 'fillRect')).toEqual([
        [0, 0, 8, 5],
        [0, 10, 8, 5],
      ]);
      expect(callsNamed(calls, 'translate')).toEqual([]);
    });

    it('runs the gradient across each line by itself with Gradient per line on', () => {
      const { calls, gradient } = drawGradient({ scanlineGradientPerLine: true });

      // One line's box: 8 wide, 5 high; each line is drawn there, moved down to its place.
      expect(gradient.line).toEqual([4, 0, 4, 5]);
      expect(callsNamed(calls, 'translate')).toEqual([
        [0, 0],
        [0, 10],
      ]);
      expect(callsNamed(calls, 'fillRect')).toEqual([
        [0, 0, 8, 5],
        [0, 0, 8, 5],
      ]);
    });

    it('turns the gradient by its angle: 90 runs left to right', () => {
      const { gradient } = drawGradient({ scanlineGradientAngle: 90 });

      expect(gradient.line.map((value) => Math.round(value * 1e9) / 1e9 + 0)).toEqual([0, 8, 8, 8]);
    });

    it('is a solid color again with the gradient off, whatever the other gradient settings', () => {
      const { lines, fills } = draw(8, 16, {
        scanlineSecondaryColor: '#0000ff',
        scanlineGradient: false,
        scanlineGradientAngle: 45,
        scanlineGradientPerLine: true,
      });

      expect(fills).toEqual(['rgba(0, 0, 0, 1)']);
      expect(lines).toEqual([
        [0, 0, 8, 5],
        [0, 10, 8, 5],
      ]);
    });
  });
});
