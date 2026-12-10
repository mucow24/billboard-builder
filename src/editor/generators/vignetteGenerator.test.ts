import { afterEach, describe, expect, it, vi } from 'vitest';

import { createFakeContext2D } from '../../test/fakeCanvasContext';
import { callsNamed, createRecorder, type RecordedCall } from '../../test/recorder';
import { edgeVignetteDarkness, vignetteGeneratorSpec, type VignetteGeneratorParams } from './vignetteGenerator';

// A 1000 x 600 canvas whose darkening reaches 100 px in from each edge.
const W = 1000;
const H = 600;
const REACH = 100;
const darkness = (shape: 'edges' | 'rounded', x: number, y: number) => edgeVignetteDarkness(shape, x, y, W, H, REACH);

describe('edge vignettes', () => {
  it.each(['edges', 'rounded'] as const)('%s: clear inside the reach, darkening straight in from an edge, full at it', (shape) => {
    expect(darkness(shape, W / 2, H / 2)).toBe(0);
    expect(darkness(shape, 150, H / 2)).toBe(0);
    expect(darkness(shape, 100, H / 2)).toBe(0);
    expect(darkness(shape, 75, H / 2)).toBeCloseTo(0.25);
    expect(darkness(shape, W / 2, 50)).toBeCloseTo(0.5);
    expect(darkness(shape, W - 25, H / 2)).toBeCloseTo(0.75);
    expect(darkness(shape, W / 2, H)).toBe(1);
  });

  it('edges: lines of equal darkness turn a square corner', () => {
    // Along the line half way into the reach, a corner point is as dark as
    // the middle of either side: the line runs straight into the corner.
    expect(darkness('edges', 50, 50)).toBeCloseTo(0.5);
    expect(darkness('edges', 50, 80)).toBeCloseTo(0.5);
    expect(darkness('edges', 80, 50)).toBeCloseTo(0.5);
    expect(darkness('edges', 70, 70)).toBeCloseTo(0.3);
  });

  it('rounded: lines of equal darkness round the corner about the clear area', () => {
    // The point 50 px from the clear area's corner, along the diagonal, is
    // half dark, as a side is 50 px in; the square corner point is darker.
    const along = 100 - 50 / Math.SQRT2;
    expect(darkness('rounded', along, along)).toBeCloseTo(0.5);
    expect(darkness('rounded', 50, 50)).toBeCloseTo(Math.SQRT1_2);
    // Past the reach from the clear area's corner it is at its darkest, so
    // the canvas's own corner is.
    expect(darkness('rounded', 5, 5)).toBe(1);
  });

  it('draws nothing for a reach of 0 or less', () => {
    expect(edgeVignetteDarkness('edges', 0, 0, W, H, 0)).toBe(0);
    expect(edgeVignetteDarkness('rounded', 0, 0, W, H, -5)).toBe(0);
  });
});

describe('drawing an edge vignette', () => {
  // The darkness is worked out on a canvas of the module's own; its context records here.
  let sampleCalls: RecordedCall[] = [];
  let contextAvailable = true;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function draw(width: number, height: number, overrides: Partial<VignetteGeneratorParams>) {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      if (!contextAvailable) return null;
      const recorder = createRecorder(createFakeContext2D(this));
      sampleCalls = recorder.calls;
      return recorder.target;
    } as unknown as HTMLCanvasElement['getContext']);
    sampleCalls = [];
    const { target: ctx, calls } = createRecorder(createFakeContext2D());
    const params = { ...vignetteGeneratorSpec.createDefaultParams(), intensity: 1, ...overrides };
    vignetteGeneratorSpec.draw(ctx, width, height, params, 0);
    return calls;
  }

  /** The alpha of each sample put into the sample canvas, row by row. */
  function sampleAlphas(): { width: number; alphas: number[] } {
    const [[image]] = callsNamed(sampleCalls, 'putImageData') as [[ImageData]];
    const alphas = Array.from({ length: image.width * image.height }, (_, i) => image.data[i * 4 + 3]);
    return { width: image.width, alphas };
  }

  it('works out every sample and draws them up over the canvas, smoothed', () => {
    const calls = draw(40, 20, { vignetteShape: 'edges', vignetteSize: 0.5 });

    const { width, alphas } = sampleAlphas();
    expect(width).toBe(40);
    expect(alphas).toHaveLength(800);
    // The sample at the middle of the canvas is clear; the one in its corner nearly black.
    expect(alphas[10 * 40 + 20]).toBe(Math.round(255 * edgeVignetteDarkness('edges', 20.5, 10.5, 40, 20, 10)));
    expect(alphas[0]).toBe(Math.round(255 * edgeVignetteDarkness('edges', 0.5, 0.5, 40, 20, 10)));
    expect(alphas[0]).toBeGreaterThan(240);
    expect(callsNamed(calls, 'imageSmoothingEnabled')).toEqual([[true]]);
    expect(callsNamed(calls, 'drawImage').map(([, ...box]) => box)).toEqual([[0, 0, 40, 20]]);
  });

  it('scales the darkness by Intensity', () => {
    draw(40, 20, { vignetteShape: 'rounded', vignetteSize: 0.5, intensity: 0.5 });

    const { alphas } = sampleAlphas();
    expect(alphas[0]).toBe(Math.round(255 * 0.5 * edgeVignetteDarkness('rounded', 0.5, 0.5, 40, 20, 10)));
  });

  it('works a canvas over 2048 px out at 2048 samples on its long side', () => {
    draw(4096, 64, { vignetteShape: 'edges' });

    const { width, alphas } = sampleAlphas();
    expect(width).toBe(2048);
    expect(alphas).toHaveLength(2048 * 32);
  });

  it('paints nothing at a Size of 0, or without a context to work in', () => {
    expect(callsNamed(draw(40, 20, { vignetteShape: 'edges', vignetteSize: 0 }), 'drawImage')).toEqual([]);
    contextAvailable = false;
    try {
      expect(callsNamed(draw(40, 20, { vignetteShape: 'rounded' }), 'drawImage')).toEqual([]);
    } finally {
      contextAvailable = true;
    }
  });
});

