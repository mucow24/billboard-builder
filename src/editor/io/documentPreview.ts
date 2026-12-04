import type { CanvasSize } from '../document/documentTypes';

/** The longer side of a library preview, in pixels: about twice the size it is shown at. */
const PREVIEW_MAX_DIMENSION = 480;

/** The pixel ratio a library preview of `canvas` is exported at: never above 1. */
export function previewPixelRatio(canvas: CanvasSize): number {
  return Math.min(1, PREVIEW_MAX_DIMENSION / Math.max(canvas.width, canvas.height));
}
