import { clampRasterResolution, getMaxTextureSize } from '../../../geometry/rasterCaps';
import { drawContourOutline, outlineBox } from '../../../text/contourOutline';
import { TEXEL_BLOCK } from '../../../text/textInkOverhang';
import type { TextOutlineShape } from '../../../text/types';
import { registerTextCanvas } from '../testHarness/rendererStats';

export interface VectorOutlineImage {
  /** The outline in white: whoever shows it tints it. */
  canvas: HTMLCanvasElement;
  /** Where the canvas goes, in px of the item. */
  x: number;
  y: number;
  /** Texels per px. */
  resolution: number;
}

const OPAQUE = '#ffffff';

/**
 * Draw the outline of `shapes` (`text/vectorTextOutline`), `strokeWidth` px
 * wide, with `drawContourOutline`, on the texels of the fill it goes around:
 * at `fill.resolution` (clamped only to the GPU's largest side, as the fill's
 * texts are, B24) and from a corner a whole number of blocks of 16 texels
 * from the fill's text at (`fill.x`, `fill.y`), whose texture's padding
 * (`fill.padding`, in px) is whole blocks too (B14), and at least one block
 * outside that texture's corner (B36). Drawing it takes two more canvases of
 * its size for a moment. Null where there is nothing to draw with.
 */
export function rasteriseVectorOutline(
  shapes: TextOutlineShape[],
  strokeWidth: number,
  fill: { x: number; y: number; resolution: number; padding: number },
): VectorOutlineImage | null {
  if (typeof document === 'undefined' || typeof Path2D === 'undefined' || shapes.length === 0) return null;

  const boxes = shapes.map((shape) => outlineBox(shape, strokeWidth));
  const right = Math.max(...boxes.map((box) => box.right));
  const bottom = Math.max(...boxes.map((box) => box.bottom));
  // Clamped by its far edges from the item's corner, as the fill is by the item's box; snapping
  // below adds less than a block a side, which the clamp's own margin covers.
  const resolution = clampRasterResolution(fill.resolution, Math.max(right, bottom, 1), getMaxTextureSize());
  const block = TEXEL_BLOCK / resolution;
  const onBlocks = (edge: number, origin: number) => origin + Math.floor((edge - origin) / block + 1e-9) * block;
  // The image goes under the fill, and a quad drawn over another on exactly the same quad loses
  // samples to it along their shared diagonal (B36): its left and top edges are at least a block
  // outside the fill texture's. Its right and bottom edges may still meet the fill's; the two
  // quads then differ at their corners, as the stroke's and the fill's may under that rule.
  const left = Math.min(onBlocks(Math.min(...boxes.map((box) => box.left)), fill.x), fill.x - fill.padding - block);
  const top = Math.min(onBlocks(Math.min(...boxes.map((box) => box.top)), fill.y), fill.y - fill.padding - block);
  const width = Math.max(1, right - left);
  const height = Math.max(1, bottom - top);

  const makeCanvas = () => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(width * resolution));
    canvas.height = Math.max(1, Math.ceil(height * resolution));
    // Counted apart by the stats tracker's peak: Pixi's pool does not lend it.
    registerTextCanvas(canvas);
    const context = canvas.getContext('2d');
    return context ? { canvas, context } : null;
  };
  const image = makeCanvas();
  const piece = makeCanvas();
  const inside = makeCanvas();
  if (!image || !piece || !inside) return null;

  drawContourOutline(
    image.context,
    piece.context,
    inside.context,
    shapes,
    strokeWidth,
    { resolution, x: left * resolution, y: top * resolution },
    OPAQUE,
    (d) => new Path2D(d),
  );

  // Give the working canvases' memory back now, not when they are collected.
  for (const { canvas } of [piece, inside]) {
    canvas.width = 0;
    canvas.height = 0;
  }
  return { canvas: image.canvas, x: left, y: top, resolution };
}
