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
});
