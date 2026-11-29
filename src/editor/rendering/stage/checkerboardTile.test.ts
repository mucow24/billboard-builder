import { describe, expect, it } from 'vitest';

import { CHECKERBOARD_CELL_SIZE, CHECKERBOARD_TILE_SCALE, createCheckerboardTilePixels } from './checkerboardTile';

describe('createCheckerboardTilePixels', () => {
  it('lights the top-left and bottom-right cells of a two-by-two-cell tile', () => {
    const { pixels, side } = createCheckerboardTilePixels();
    const cell = side / 2;
    expect(cell * CHECKERBOARD_TILE_SCALE).toBe(CHECKERBOARD_CELL_SIZE);
    expect(Math.log2(side) % 1).toBe(0);

    const texel = (x: number, y: number) => Array.from(pixels.slice((y * side + x) * 4, (y * side + x + 1) * 4));
    for (const [x, y] of [
      [0, 0],
      [cell - 1, cell - 1],
      [cell, cell],
      [side - 1, side - 1],
    ]) {
      expect(texel(x, y), `texel ${x},${y}`).toEqual([255, 255, 255, 255]);
    }
    for (const [x, y] of [
      [cell, 0],
      [side - 1, cell - 1],
      [0, cell],
      [cell - 1, side - 1],
    ]) {
      expect(texel(x, y), `texel ${x},${y}`).toEqual([0, 0, 0, 0]);
    }
    const lit = pixels.filter((value, index) => index % 4 === 3 && value === 255).length;
    expect(lit).toBe(side * side / 2);
  });
});
