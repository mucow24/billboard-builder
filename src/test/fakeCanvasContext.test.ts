import { describe, expect, it } from 'vitest';

import {
  FAKE_ADVANCE_PER_EM,
  FAKE_CAP_HEIGHT_PER_EM,
  FAKE_DESCENT_PER_EM,
  FAKE_FONT_ASCENT_PER_EM,
  createFakeContext2D,
  fakeFontSize,
  withoutCanvasContext,
} from './fakeCanvasContext';

const canvasContext = () => document.createElement('canvas').getContext('2d');

describe('the fake 2D context the test setup installs', () => {
  it('is what a canvas gives for "2d", the same one each time, and nothing for WebGL', () => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');

    expect(context).not.toBeNull();
    expect(canvas.getContext('2d')).toBe(context);
    expect(context?.canvas).toBe(canvas);
    expect(context).toBeInstanceOf(CanvasRenderingContext2D);
    expect(canvas.getContext('webgl')).toBeNull();
    expect(canvas.getContext('webgl2')).toBeNull();
  });

  it('measures text by the documented metrics, whatever the family and weight', () => {
    const context = canvasContext()!;
    context.font = 'italic bold 20px "Some Family", sans-serif';
    const metrics = context.measureText('Hello');

    expect(metrics.width).toBeCloseTo(5 * FAKE_ADVANCE_PER_EM * 20);
    expect(metrics.actualBoundingBoxLeft).toBe(0);
    expect(metrics.actualBoundingBoxRight).toBeCloseTo(metrics.width);
    expect(metrics.actualBoundingBoxAscent).toBeCloseTo(FAKE_CAP_HEIGHT_PER_EM * 20);
    expect(metrics.actualBoundingBoxDescent).toBeCloseTo(FAKE_DESCENT_PER_EM * 20);
    expect(metrics.fontBoundingBoxAscent).toBeCloseTo(FAKE_FONT_ASCENT_PER_EM * 20);

    context.font = '20px serif';
    expect(context.measureText('Hello').width).toBeCloseTo(metrics.width);
  });

  it('counts code points, so an astral character is one advance', () => {
    const context = canvasContext()!;
    context.font = '10px sans-serif';
    const smile = String.fromCodePoint(0x1f600);

    expect(context.measureText(`a${smile}`).width).toBeCloseTo(2 * FAKE_ADVANCE_PER_EM * 10);
  });

  it('gives an empty text no width and no ink', () => {
    const metrics = canvasContext()!.measureText('');

    expect(metrics.width).toBe(0);
    expect(metrics.actualBoundingBoxAscent).toBe(0);
    expect(metrics.actualBoundingBoxDescent).toBe(0);
  });

  it('reads the font size from the font shorthand, 10px where it names none', () => {
    expect(fakeFontSize('bold 48px Inter')).toBe(48);
    expect(fakeFontSize('12.5px/1.2 serif')).toBe(12.5);
    expect(fakeFontSize('serif')).toBe(10);
    expect(canvasContext()!.font).toBe('10px sans-serif');
  });

  it('tracks the transform, and save and restore keep it with the drawing state', () => {
    const context = createFakeContext2D();
    context.scale(2, 3);
    context.translate(5, 7);
    context.fillStyle = '#ff0000';
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = '#00ff00';

    expect(context.getTransform().isIdentity).toBe(true);
    context.restore();
    const { a, d, e, f } = context.getTransform();
    expect({ a, d, e, f }).toEqual({ a: 2, d: 3, e: 10, f: 21 });
    expect(context.fillStyle).toBe('#ff0000');
  });

  it('draws nothing: what is read back is transparent', () => {
    const context = createFakeContext2D();
    context.fillRect(0, 0, 10, 10);
    const pixels = context.getImageData(0, 0, 4, 3);

    expect(pixels.width).toBe(4);
    expect(pixels.height).toBe(3);
    expect(pixels.data).toHaveLength(4 * 3 * 4);
    expect(pixels.data.every((value) => value === 0)).toBe(true);
  });

  it('can be taken away for a test of the code that copes without a canvas', () => {
    expect(withoutCanvasContext(canvasContext)).toBeNull();
    expect(canvasContext()).not.toBeNull();
  });
});
