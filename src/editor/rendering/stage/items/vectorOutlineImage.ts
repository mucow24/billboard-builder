import { clampRasterResolution, getMaxTextureSize } from '../../../geometry/rasterCaps';
import { drawContourOutline, outlineBox } from '../../../text/contourOutline';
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

/**
 * The image is no larger than this, in texels. Drawing it takes two more
 * canvases of its size for a moment; past this it is drawn smaller and shown
 * scaled up. (An image of 16 million texels did not show at all: Chromium on
 * Windows, November 2026.)
 */
const MAX_TEXELS = 8_000_000;

const OPAQUE = '#ffffff';

/**
 * Draw the outline of `shapes` (`text/vectorTextOutline`), `strokeWidth` px
 * wide, at `requestedResolution` texels per px or as near as the image may be
 * large, with `drawContourOutline`. Null where there is nothing to draw with.
 */
export function rasteriseVectorOutline(
  shapes: TextOutlineShape[],
  strokeWidth: number,
  requestedResolution: number,
): VectorOutlineImage | null {
  if (typeof document === 'undefined' || typeof Path2D === 'undefined' || shapes.length === 0) return null;

  const boxes = shapes.map((shape) => outlineBox(shape, strokeWidth));
  const left = Math.floor(Math.min(...boxes.map((box) => box.left)));
  const top = Math.floor(Math.min(...boxes.map((box) => box.top)));
  const width = Math.max(1, Math.ceil(Math.max(...boxes.map((box) => box.right))) - left);
  const height = Math.max(1, Math.ceil(Math.max(...boxes.map((box) => box.bottom))) - top);
  const resolution = Math.min(
    clampRasterResolution(requestedResolution, Math.max(width, height, 1), getMaxTextureSize()),
    Math.sqrt(MAX_TEXELS / Math.max(1, width * height)),
  );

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
