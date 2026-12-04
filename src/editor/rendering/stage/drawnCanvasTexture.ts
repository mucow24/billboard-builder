import { CanvasSource, Texture } from 'pixi.js';

/**
 * A texture over a canvas already drawn, `resolution` texels to the px, that
 * leaves the canvas as it is.
 *
 * Pixi's `CanvasSource`, given a resolution, works the canvas's size out in
 * px and back (width / resolution * resolution), and where that is not
 * exactly the width (496 / 1.875 * 1.875 is 496.00000000000006) assigns the
 * canvas its size, which clears it: at resolutions 1.875 and 3.75 (device
 * pixel ratio 1.25 at 150% and 300%), 166 of every 4000 widths, and as many
 * heights, came out empty. Made at resolution 1, the source takes the
 * canvas's texels as they are; setting its resolution then changes only its
 * size in px.
 */
export function drawnCanvasTexture(canvas: HTMLCanvasElement, resolution: number): Texture {
  const source = new CanvasSource({ resource: canvas, resolution: 1 });
  source.resolution = resolution;
  return new Texture({ source });
}
