import fs from 'node:fs/promises';

import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  captureDownload,
  clickToolbarPopoverItem,
  createGroupedProjectDocument,
  createGroupNodeFixture,
  createImageFixture,
  createProjectDocument,
  createRectangleFixture,
  createTextFixture,
  exportPngPixels,
  openFreshEditor,
  uploadProject,
  waitForBundledFonts,
} from './support/editor';
import { readState } from './support/harness';

/**
 * Drop shadows as the canvas draws them, read back from Export > PNG, the
 * canvas as Pixi drew it, on a white background.
 */

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Export > PNG and, in each box, the darkest pixel: the lowest mean of its red, green and blue. */
async function darkestIn(page: Page, boxes: Box[]): Promise<number[]> {
  const download = await captureDownload(page, async () => {
    await clickToolbarPopoverItem(page, 'Export', 'PNG');
  });
  const png = await fs.readFile(await download.path());
  // Kept with the test's output: what to look at when a check fails.
  await fs.writeFile(test.info().outputPath('export.png'), png);
  return page.evaluate(
    async ({ base64, regions }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2d context');
      context.drawImage(image, 0, 0);
      return regions.map((box) => {
        const { data } = context.getImageData(box.left, box.top, box.right - box.left, box.bottom - box.top);
        let darkest = 255;
        for (let i = 0; i < data.length; i += 4) {
          darkest = Math.min(darkest, (data[i] + data[i + 1] + data[i + 2]) / 3);
        }
        return darkest;
      });
    },
    { base64: png.toString('base64'), regions: boxes },
  );
}

test.describe('Drop shadow', () => {
  // Bug #26: the shadow filter of shapes, images and generators took its
  // offset in screen axes, so it stayed put while the item turned; a text's
  // shadow, and the SVG export's, turn with the item.
  test('PI-11b turns with a rotated shape, image or grouped item', async ({ page }) => {
    // Falling 40 px "down" in each item's own axes: turned 90 degrees, that
    // is 40 px to the item's left on the canvas.
    const shadow = { color: '#000000', blur: 0, offsetX: 0, offsetY: 40, opacity: 1 };
    // Each item turns about its top-left corner, (x, y): a w x h item turned
    // 90 degrees covers x - h to x, y to y + w.
    const rectangle = createRectangleFixture({
      id: 'turned-rectangle',
      x: 600,
      y: 300,
      width: 200,
      height: 200,
      rotation: 90,
      fill: '#ff0000',
      shadow,
    });
    const image = createImageFixture({ id: 'turned-image', x: 300, y: 600, rotation: 90, shadow });
    const grouped = createRectangleFixture({
      id: 'grouped-rectangle',
      x: 900,
      y: 100,
      width: 100,
      height: 100,
      rotation: 90,
      fill: '#ff0000',
      shadow,
    });
    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([rectangle, image, createGroupNodeFixture([grouped])], {
        background: '#ffffffff',
      }),
    );
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(3);

    // Beside each item on its left, and just below it.
    const samples = [
      { item: 'turned-rectangle', left: { x: 380, y: 400 }, below: { x: 500, y: 520 } },
      { item: 'turned-image', left: { x: 190, y: 680 }, below: { x: 255, y: 780 } },
      { item: 'grouped-rectangle', left: { x: 780, y: 150 }, below: { x: 850, y: 220 } },
    ];
    const pixels = await exportPngPixels(
      page,
      samples.flatMap((sample) => [sample.left, sample.below]),
    );
    const dark = (p: { r: number; g: number; b: number }) => p.r + p.g + p.b < 60;
    expect(
      samples.map((sample, index) => ({
        item: sample.item,
        leftDark: dark(pixels[index * 2]),
        belowDark: dark(pixels[index * 2 + 1]),
      })),
    ).toEqual(samples.map((sample) => ({ item: sample.item, leftDark: true, belowDark: false })));
  });

  // Bug #27: every canvas path drew the shadow with Opacity alone and dropped
  // the colour's own alpha, so a see-through colour came out fully opaque.
  // The SVG export multiplies the two.
  test('PI-11a draws a see-through shadow colour see-through, for shapes and every kind of text', async ({ page }) => {
    // Black at 20%, Opacity 1, falling 120 px below each item and clear of it.
    const shadow = { color: '#00000033', blur: 0, offsetX: 0, offsetY: 120, opacity: 1 };
    const text = { fontFamily: 'Barlow', fontSize: 70, fill: '#ff0000', width: 240, height: 100, shadow };
    const columns = [60, 360, 660, 960];
    const items = [
      createRectangleFixture({ id: 'shape', x: columns[0], y: 100, width: 200, height: 80, fill: '#ff0000', shadow }),
      createTextFixture({ id: 'plain-text', ...text, x: columns[1], y: 100, text: 'HO' }),
      createTextFixture({ id: 'outlined-text', ...text, x: columns[2], y: 100, text: 'HO', stroke: '#ff0000', strokeWidth: 8 }),
      createTextFixture({ id: 'tagged-text', ...text, x: columns[3], y: 100, text: 'H<b>O</b>' }),
    ];
    await openFreshEditor(page);
    await waitForBundledFonts(page);
    await uploadProject(page, {
      ...createProjectDocument(items),
      canvas: { width: 1260, height: 400 },
      background: '#ffffffff',
    });

    // Below each item, where only its shadow is.
    const darkest = await darkestIn(
      page,
      columns.map((left) => ({ left, top: 205, right: left + 240, bottom: 330 })),
    );
    // 20% black over white is 255 * 0.8 = 204.
    for (const [index, value] of darkest.entries()) {
      expect(value, `${items[index].id}: darkest pixel of its shadow`).toBeGreaterThan(195);
      expect(value, `${items[index].id}: darkest pixel of its shadow`).toBeLessThan(212);
    }
  });
});
