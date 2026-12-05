import { describe, expect, it } from 'vitest';

import { canvasTexture } from './canvasTexture';

/** A canvas that records every write of its size: any write clears a real one. */
function recordingCanvas(width: number, height: number) {
  const writes: string[] = [];
  let w = width;
  let h = height;
  const canvas = {
    get width() {
      return w;
    },
    set width(value: number) {
      writes.push(`width = ${value}`);
      w = Math.trunc(value);
    },
    get height() {
      return h;
    },
    set height(value: number) {
      writes.push(`height = ${value}`);
      h = Math.trunc(value);
    },
  };
  return { canvas: canvas as unknown as HTMLCanvasElement, writes };
}

// PR 5's case. Pixi's CanvasSource, given a resolution, assigns the canvas its
// size when size / resolution * resolution is not exactly the size (496 /
// 1.875 * 1.875 is 496.00000000000006), which clears what was drawn: 166 of
// every 4000 sizes at 1.875 and 3.75. The stage therefore builds its sources
// without a resolution and scales the sprite by 1 / resolution instead (see
// PixiTextContent.test.tsx).
describe('canvasTexture', () => {
  it('never writes the size of the canvas it is given', () => {
    for (let size = 1; size <= 1024; size += 1) {
      const { canvas, writes } = recordingCanvas(size, 1025 - size);
      canvasTexture(canvas);
      expect(writes, `${size} x ${1025 - size}`).toEqual([]);
    }
  });

  it('is as large as the canvas, at resolution 1', () => {
    const { canvas } = recordingCanvas(496, 62);
    const texture = canvasTexture(canvas);
    expect(texture.source.resolution).toBe(1);
    expect([texture.source.pixelWidth, texture.source.pixelHeight]).toEqual([496, 62]);
    expect([texture.width, texture.height]).toEqual([496, 62]);
  });
});
