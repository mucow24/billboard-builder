import { expect, test } from './support/test';

import { createImageFixture, createProjectDocument } from './support/fixtures';
import { exportPngPixels } from './support/files';
import { addGenerator } from './support/panels';
import { openEditorWithSavedCanvas, openFreshEditor } from './support/startup';
import { zoomTo } from './support/viewport';

// A PNG export is the same whatever the editor's zoom (B104). The stage draws
// generators and SVG images into textures sized for the zoom it has settled
// on, up to 4x the canvas; an export draws them again at its own resolution
// rather than shrinking those.

/** 2,000 pixels along a slanted line across the middle of the canvas, which crosses many edges. */
const LINE = Array.from({ length: 2000 }, (_, i) => ({ x: 20 + i, y: 700 + (i % 600) }));

/** How many of two exports' pixels differ by more than `levels` in any channel. */
function differing(a: { r: number; g: number; b: number; a: number }[], b: typeof a, levels = 2): number {
  return a.filter(
    (p, i) =>
      Math.abs(p.r - b[i].r) > levels || Math.abs(p.g - b[i].g) > levels || Math.abs(p.b - b[i].b) > levels || Math.abs(p.a - b[i].a) > levels,
  ).length;
}

test.describe('export at any zoom', () => {
  for (const name of ['Burst Rays', 'Zigzags', 'Flat Grid', 'Noise']) {
    test(`B104 a ${name} layer exports the same at 300% as at 100%`, async ({ page }) => {
      await openFreshEditor(page);
      await addGenerator(page, name);

      await zoomTo(page, 100);
      const atHundred = await exportPngPixels(page, LINE);
      await zoomTo(page, 300);
      const atThreeHundred = await exportPngPixels(page, LINE);

      expect(atHundred.some((p) => p.a > 0), 'the layer is in the export').toBe(true);
      expect(differing(atHundred, atThreeHundred), 'pixels that came out differently zoomed in').toBe(0);
    });
  }

  test('B104 an SVG image, turned and enlarged, exports the same at 300% as at 100%', async ({ page }) => {
    // Turned, so its edges cross pixels; enlarged, so it is drawn from its source at more than its own size.
    const image = createImageFixture({ id: 'svg', x: 400, y: 500, width: 1200, height: 675, rotation: 20 });
    await openEditorWithSavedCanvas(page, createProjectDocument([image]));
    const across = Array.from({ length: 2000 }, (_, i) => ({ x: 300 + (i % 1400), y: 500 + Math.floor(i / 1400) * 300 + (i % 700) }));

    await zoomTo(page, 100);
    const atHundred = await exportPngPixels(page, across);
    await zoomTo(page, 300);
    const atThreeHundred = await exportPngPixels(page, across);

    expect(atHundred.some((p) => p.a > 0), 'the image is in the export').toBe(true);
    expect(differing(atHundred, atThreeHundred), 'pixels that came out differently zoomed in').toBe(0);
  });
});
