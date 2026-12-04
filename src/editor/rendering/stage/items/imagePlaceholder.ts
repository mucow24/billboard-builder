import type { Graphics } from 'pixi.js';

/** The broken-image marker's red lines, in screen pixels, whatever the zoom. */
export const BROKEN_IMAGE_LINE_PX = 4;
/** The light edge on each side of a red line, in screen pixels: it reads on red and dark artwork. */
const BROKEN_IMAGE_HALO_PX = 1;
const BROKEN_IMAGE_RED = 0xe00000;

/**
 * What an image item shows in place of its picture: a faint box while it
 * loads, and once it has failed to load (or has fired nothing within the image
 * store's deadline) the broken-image marker: a red tint, a thick red outline
 * inside its bounds and a red cross from corner to corner, each line edged in
 * white. The lines keep their thickness on screen at every zoom (`zoom`, the
 * screen pixels per canvas unit). No export writes it: they refuse a shown
 * broken image (`actions/brokenImages.ts`).
 */
export function drawImagePlaceholder(
  g: Graphics,
  status: 'loading' | 'error',
  width: number,
  height: number,
  zoom: number,
): void {
  g.clear();
  g.rect(0, 0, width, height);
  if (status === 'loading') {
    g.fill({ color: 0x334455, alpha: 0.3 });
    g.stroke({ color: 0x5588aa, alpha: 0.5, width: 1 });
    return;
  }
  g.fill({ color: BROKEN_IMAGE_RED, alpha: 0.3 });
  const line = BROKEN_IMAGE_LINE_PX / zoom;
  const halo = line + (2 * BROKEN_IMAGE_HALO_PX) / zoom;
  // The cross runs between the outline's inner corners.
  const inset = Math.min(line, width / 2, height / 2);
  const cross = (): void => {
    g.moveTo(inset, inset).lineTo(width - inset, height - inset);
    g.moveTo(width - inset, inset).lineTo(inset, height - inset);
  };
  for (const [color, lineWidth] of [
    [0xffffff, halo],
    [BROKEN_IMAGE_RED, line],
  ] as const) {
    g.rect(0, 0, width, height);
    g.stroke({ color, width: lineWidth, alignment: 1 });
    cross();
    g.stroke({ color, width: lineWidth });
  }
}
