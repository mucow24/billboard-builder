import { BufferImageSource, Texture } from 'pixi.js';

// The checkerboard behind a transparent canvas: white at CHECKERBOARD_ALPHA on
// every other CHECKERBOARD_CELL_SIZE cell, the top-left cell lit, partial cells
// cut at the right and bottom edges. A TilingSprite the size of the canvas
// repeats a two-by-two-cell tile, so drawing it costs the same at every canvas
// size (a rectangle per cell blocked the page for seconds on a large canvas).

/** Side of a checkerboard cell, in canvas px. */
export const CHECKERBOARD_CELL_SIZE = 20;
/** Opacity of the lit (white) cells. */
export const CHECKERBOARD_ALPHA = 0.025;

/**
 * Side of a cell in the tile, in texels. A power of two, so every mip level
 * down to one texel per cell is still an exact checkerboard.
 */
const TILE_CELL_TEXELS = 32;

/** Scale from tile texels to canvas px. */
export const CHECKERBOARD_TILE_SCALE = CHECKERBOARD_CELL_SIZE / TILE_CELL_TEXELS;

/**
 * RGBA pixels of the tile, `2 * TILE_CELL_TEXELS` on a side: opaque white in
 * the top-left and bottom-right cells, transparent in the other two. The
 * sprite's alpha gives the lit cells their opacity, so it is not rounded to
 * a texel's 8 bits.
 */
export function createCheckerboardTilePixels(): { pixels: Uint8Array; side: number } {
  const side = TILE_CELL_TEXELS * 2;
  const pixels = new Uint8Array(side * side * 4);
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      if (x < TILE_CELL_TEXELS !== y < TILE_CELL_TEXELS) continue;
      pixels.fill(255, (y * side + x) * 4, (y * side + x + 1) * 4);
    }
  }
  return { pixels, side };
}

let tile: Texture | null = null;

/** The shared tile texture, made on first use. */
export function getCheckerboardTile(): Texture {
  if (!tile) {
    const { pixels, side } = createCheckerboardTilePixels();
    tile = Texture.from(
      new BufferImageSource({
        resource: pixels,
        width: side,
        height: side,
        label: 'canvas-checkerboard-tile',
        addressMode: 'repeat',
        // Magnified, a texel covers up to 10 screen px (at 1600%): nearest
        // keeps the cell edges as sharp as the rectangles they replace.
        // Minified, mipmaps average the cells smoothly.
        magFilter: 'nearest',
        minFilter: 'linear',
        mipmapFilter: 'linear',
        autoGenerateMipmaps: true,
      }),
    );
  }
  return tile;
}
