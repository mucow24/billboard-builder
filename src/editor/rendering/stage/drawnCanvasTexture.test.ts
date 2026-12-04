import { describe, expect, it } from 'vitest';

import { drawnCanvasTexture } from './drawnCanvasTexture';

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

describe('drawnCanvasTexture', () => {
  // Pixi's CanvasSource, given a resolution, assigns the canvas its size when
  // size / resolution * resolution is not exactly the size (496 / 1.875 * 1.875
  // is 496.00000000000006), which clears what was drawn: 166 of every 4000
  // sizes at 1.875 and 3.75.
  it('never writes the size of the canvas it is given', () => {
    for (const resolution of [1, 1.25, 1.5, 1.875, 2, 2.5, 3, 3.75, 4, 6]) {
      for (let size = 1; size <= 1024; size += 1) {
        const { canvas, writes } = recordingCanvas(size, 1025 - size);
        drawnCanvasTexture(canvas, resolution);
        expect(writes, `${size} x ${1025 - size} at ${resolution}`).toEqual([]);
      }
    }
  });

  it('is as large in px as the canvas is at its resolution', () => {
    const { canvas } = recordingCanvas(496, 62);
    const texture = drawnCanvasTexture(canvas, 1.875);
    expect(texture.source.pixelWidth).toBe(496);
    expect(texture.source.pixelHeight).toBe(62);
    expect(texture.source.resolution).toBe(1.875);
    expect(texture.width).toBe(496 / 1.875);
    expect(texture.height).toBe(62 / 1.875);
  });
});
