/**
 * Draws a loaded SVG image element onto a new canvas of the given pixel size,
 * or returns null where no 2D context can be had. Browsers render an SVG
 * image source at the destination size of a drawImage call, so drawing anew
 * for each size is what keeps vector content crisp across zoom and stretch.
 * Called in a layout effect (`useCanvasTexture`), which owns the canvas.
 */
export function rasteriseSvgImage(
  imageElement: HTMLImageElement,
  pixelWidth: number,
  pixelHeight: number,
): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(pixelWidth));
  canvas.height = Math.max(1, Math.round(pixelHeight));

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  // drawImage re-rasterizes the SVG using the image's *computed* color scheme.
  // SVGs are loaded inside a forced-light host so imports don't pick up a
  // dark-mode variant (which often paints solid black), but when the host
  // was only just attached the light scheme may not be committed yet: the
  // first raster then samples the stale dark scheme and bakes a black canvas.
  // Force a style and layout flush so the light scheme is applied before drawing.
  if (imageElement.parentElement) {
    void getComputedStyle(imageElement).colorScheme;
    void imageElement.offsetWidth;
  }
  ctx.drawImage(imageElement, 0, 0, canvas.width, canvas.height);
  return canvas;
}
