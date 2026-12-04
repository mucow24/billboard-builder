import { beforeAll, describe, expect, it, vi } from 'vitest';

import { createFakeContext2D } from '../../test/fakeCanvasContext';
import { callsNamed, createRecorder, type RecordedCall } from '../../test/recorder';
import { noiseGeneratorSpec, type NoiseGeneratorParams } from './noiseGenerator';

/**
 * The noise is made on a canvas of its own, which the module creates on its
 * first draw and keeps for good. Vitest loads modules afresh for each test
 * file, and nothing else in this one draws noise, so the recorder installed
 * here is the context that canvas keeps. allGenerators.test.ts checks the
 * other generators.
 */
let inner: RecordedCall[] = [];

beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const recorder = createRecorder(createFakeContext2D(this));
    inner = recorder.calls;
    return recorder.target;
  } as unknown as HTMLCanvasElement['getContext']);
});

const WIDTH = 16;
const HEIGHT = 12;

const PAINT = new Set(['fill', 'stroke', 'fillRect', 'drawImage', 'putImageData']);

/** One draw: the calls on the destination, and on the noise canvas. */
function draw(overrides: Partial<NoiseGeneratorParams> = {}, seed = 1, scale = 1) {
  const base = createFakeContext2D();
  base.scale(scale, scale);
  const { target: ctx, calls } = createRecorder(base);
  const start = inner.length;
  noiseGeneratorSpec.draw(ctx, WIDTH, HEIGHT, { ...noiseGeneratorSpec.createDefaultParams(), ...overrides }, seed);
  return { outer: calls, inner: inner.slice(start) };
}

/** The pixels put on the noise canvas. */
function pixels(calls: RecordedCall[]): Uint8ClampedArray | undefined {
  return (callsNamed(calls, 'putImageData')[0]?.[0] as ImageData | undefined)?.data;
}

function alphas(data: Uint8ClampedArray): Set<number> {
  return new Set(data.filter((_, i) => i % 4 === 3));
}

describe('noiseGeneratorSpec', () => {
  it('lays grey grain over the destination with its default settings, restoring its save', () => {
    const { outer, inner: noise } = draw();

    const data = pixels(noise)!;
    expect(data).toHaveLength(WIDTH * HEIGHT * 4);
    expect(alphas(data)).toEqual(new Set([Math.round(255 * 0.05)]));
    expect(data[0]).toBe(data[1]);
    expect(data[1]).toBe(data[2]);
    expect(outer.map(([name]) => name)).toEqual([
      'getTransform',
      'save',
      'globalCompositeOperation',
      'setTransform',
      'drawImage',
      'restore',
    ]);
    expect(outer).toContainEqual(['globalCompositeOperation', 'overlay']);
  });

  it('draws the same grain for the same seed, and different grain for another', () => {
    expect(pixels(draw({}, 1).inner)).toEqual(pixels(draw({}, 1).inner));
    expect(pixels(draw({}, 1).inner)).not.toEqual(pixels(draw({}, 2).inner));
  });

  it("draws with its Seed Override in place of the item's seed", () => {
    const overridden = pixels(draw({ seedOverride: 7 }, 1).inner);

    expect(pixels(draw({ seedOverride: 7 }, 2).inner)).toEqual(overridden);
    expect(pixels(draw({}, 7).inner)).toEqual(overridden);
  });

  it('paints nothing at intensity 0', () => {
    const { outer, inner: noise } = draw({ intensity: 0 });

    expect([...outer, ...noise].filter(([name]) => PAINT.has(name))).toEqual([]);
  });

  // Intensity's slider minimum, 0, is the test above. Seed Override's, 0, is
  // stored as no override, so it never reaches the draw.
  it('lays opaque grain at intensity 1, its slider maximum, restoring its save', () => {
    const { outer, inner: noise } = draw({ intensity: 1 });

    expect(alphas(pixels(noise)!)).toEqual(new Set([255]));
    expect(callsNamed(outer, 'save')).toHaveLength(1);
    expect(callsNamed(outer, 'restore')).toHaveLength(1);
  });

  it('makes one grain per physical pixel under a scaled transform, and draws it unscaled', () => {
    const { outer, inner: noise } = draw({}, 1, 1.25);

    const physicalWidth = Math.round(WIDTH * 1.25);
    const physicalHeight = Math.round(HEIGHT * 1.25);
    expect(callsNamed(noise, 'createImageData')).toEqual([[physicalWidth, physicalHeight]]);
    expect(pixels(noise)).toHaveLength(physicalWidth * physicalHeight * 4);
    const [canvas] = callsNamed(outer, 'drawImage')[0] as [HTMLCanvasElement];
    expect([canvas.width, canvas.height]).toEqual([physicalWidth, physicalHeight]);
    const names = outer.map(([name]) => name);
    expect(names.indexOf('setTransform')).toBeLessThan(names.indexOf('drawImage'));
    expect(callsNamed(outer, 'setTransform')).toEqual([[1, 0, 0, 1, 0, 0]]);
  });
});
